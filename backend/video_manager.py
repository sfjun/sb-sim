try:
    import gi
    gi.require_version('Gst', '1.0')
    from gi.repository import Gst, GLib
    GST_AVAILABLE = True
    Gst.init(None)
except ImportError:
    GST_AVAILABLE = False
    print("⚠️ PyGObject(gi) 모듈이 없어 GStreamer UDP 수신이 비활성화됩니다. (모바일 카메라 기능은 정상 작동)")

import cv2
import numpy as np
import threading
import queue
import base64
import time
from datetime import datetime

try:
    from ultralytics import YOLO
    YOLO_AVAILABLE = True
except ImportError:
    YOLO_AVAILABLE = False
    print("⚠️ ultralytics가 설치되지 않아 AI 추론 없이 영상만 출력합니다.")

class VideoManager:
    def __init__(self, port=5600, callback=None):
        self.port = port
        self.callback = callback
        self.video_queue = queue.Queue(maxsize=2)
        self.loop = None
        self.thread = None
        self.pipeline = None  # 파이프라인 변수

        self.mobile_running = False
        self.mobile_thread = None
        self.ai_model = YOLO("yolov8n.pt") if YOLO_AVAILABLE else None
        self.last_ai_time = 0
        self.is_running = False
        self.cap = None

    def stop(self):
        """실행 중인 비디오 스트림 및 AI 프로세스를 안전하게 종료하는 메서드"""
        try:
            self.is_running = False
            self.mobile_running = False

            # 1. OpenCV 웹캠 / 무선 스트림 해제
            if self.cap:
                self.cap.release()
                self.cap = None

            # 2. GStreamer 파이프라인 및 GLib 루프 종료
            if self.pipeline:
                self.pipeline.set_state(Gst.State.NULL)
                self.pipeline = None
            if self.loop and self.loop.is_running():
                self.loop.quit()
                self.loop = None

            print("비디오 스트림 및 모바일 AI가 정상적으로 중지되었습니다.")
        except Exception as e:
            print(f"VideoManager stop 중 에러 발생: {e}")

    def on_new_sample(self, sink):
        if not GST_AVAILABLE:
            return None
            
        sample = sink.emit("pull-sample")
        if not sample:
            return Gst.FlowReturn.ERROR
            
        buf = sample.get_buffer()
        caps = sample.get_caps()
        
        success, map_info = buf.map(Gst.MapFlags.READ)
        if success:
            structure = caps.get_structure(0)
            width = structure.get_value("width")
            height = structure.get_value("height")
            
            data = np.frombuffer(map_info.data, dtype=np.uint8)
            frame = data.reshape((height, width, 3)).copy()
            frame_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            
            if self.video_queue.full():
                try:
                    self.video_queue.get_nowait()
                except queue.Empty:
                    pass
            self.video_queue.put(frame_rgb)
            
            # 콜백 함수 호출 규격 맞추기 및 Base64 인코딩
            if self.callback:
                try:
                    ret, buffer = cv2.imencode('.jpg', frame)
                    if ret:
                        b64_string = base64.b64encode(buffer).decode('utf-8')
                        self.callback("VIDEO_FRAME", b64_string)
                except Exception as e:
                    print(f"❌ Video callback error: {e}")
            
            buf.unmap(map_info)
        return Gst.FlowReturn.OK

    def start(self):
        if not GST_AVAILABLE:
            print("⚠️ GStreamer(gi) 라이브러리가 없어 라즈베리파이 UDP 영상 수신이 불가합니다.")
            return
            
        # 기존에 실행 중이던 스트림이 있다면 안전하게 중지
        self.stop()
        self.is_running = True

        # GStreamer UDP 수신 파이프라인 구성
        pipeline_str = (
            f"udpsrc port={self.port} ! "
            "application/x-rtp, media=video, clock-rate=90000, encoding-name=H264 ! "
            "rtph264depay ! h264parse ! avdec_h264 ! videoconvert ! "
            "video/x-raw, format=BGR ! appsink name=sink emit-signals=True"
        )

        try:
            self.pipeline = Gst.parse_launch(pipeline_str)
            sink = self.pipeline.get_by_name("sink")
            if sink:
                sink.connect("new-sample", self.on_new_sample)
            
            # 파이프라인 상태를 PLAYING으로 변경하여 수신 시작
            self.pipeline.set_state(Gst.State.PLAYING)
            
            # GLib 메인 루프를 별도 스레드로 실행
            self.loop = GLib.MainLoop()
            self.thread = threading.Thread(target=self.loop.run, daemon=True)
            self.thread.start()
            
            print(f"📡 GStreamer UDP 영상 수신 시작 (포트: {self.port})")
        except Exception as e:
            print(f"❌ GStreamer 파이프라인 시작 실패: {e}")
            self.stop()

    def start_mobile_ai(self, stream_url):
        # 기존에 돌던 영상이 있다면 먼저 깔끔하게 종료
        self.stop()
        self.is_running = True
        
        # "0", "1" 같은 숫자면 웹캠 번호로, 주소(http://...)면 문자열 그대로 인식
        src = int(stream_url) if str(stream_url).isdigit() else stream_url
        self.mobile_running = True
        self.mobile_thread = threading.Thread(target=self._mobile_ai_loop, args=(src,), daemon=True)
        self.mobile_thread.start()
        print(f"📱 무선 모바일 AI 카메라 연결 시작: {src}")

    def _mobile_ai_loop(self, src):
        if isinstance(src, int):
            cap = cv2.VideoCapture(src, cv2.CAP_DSHOW)
        else:
            cap = cv2.VideoCapture(src)
            
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)

        if not cap.isOpened():
            print(f"❌ 모바일 카메라 연결 실패: {src}")
            self.mobile_running = False
            return

        # ✨ 1. AI 전용 백그라운드 스레드 공유 변수
        latest_raw_frame = None
        last_boxes = []
        coords = []
        ai_lock = threading.Lock()

        # 🚀 AI 추론만 전담하는 별도 데몬 스레드
        def _ai_worker():
            nonlocal latest_raw_frame, last_boxes, coords
            while self.mobile_running:
                if latest_raw_frame is None or self.ai_model is None:
                    time.sleep(0.01)
                    continue

                infer_frame = latest_raw_frame.copy()
                results = self.ai_model(infer_frame, classes=[0], conf=0.5, imgsz=320, verbose=False)
                boxes = results[0].boxes

                new_boxes = []
                new_coords = []
                max_conf = 0.0

                for box in boxes:
                    x1, y1, x2, y2 = map(int, box.xyxy[0].tolist())
                    conf = float(box.conf[0])
                    if conf > max_conf:
                        max_conf = conf
                    cx, cy = int((x1 + x2) / 2), int((y1 + y2) / 2)
                    
                    new_boxes.append((x1, y1, x2, y2))
                    new_coords.append({
                        "box_2d": [x1, y1, x2, y2],
                        "center": [cx, cy],
                        "confidence": conf
                    })

                with ai_lock:
                    last_boxes = new_boxes
                    coords = new_coords

                if len(new_coords) > 0:
                    now = time.time()
                    if now - self.last_ai_time > 0.5 and self.callback:
                        self.last_ai_time = now
                        time_str = datetime.now().strftime("%H:%M:%S")
                        self.callback("AI_EVENT", {
                            "type": "PERSON_DETECTED",
                            "msg": f"요구조자 {len(new_coords)}명 감지! (모바일 AI)",
                            "conf": max_conf,
                            "count": len(new_coords),
                            "coordinates": new_coords,
                            "time": time_str
                        })
                
                time.sleep(0.05) 

        ai_thread = threading.Thread(target=_ai_worker, daemon=True)
        ai_thread.start()

        # 🎥 메인 루프
        while self.mobile_running and cap.isOpened():
            ret, frame = cap.read()
            if not ret:
                time.sleep(0.005)
                continue

            frame = cv2.resize(frame, (640, 480))
            frame = cv2.flip(frame, 1)

            latest_raw_frame = frame

            with ai_lock:
                current_boxes = list(last_boxes)

            for (x1, y1, x2, y2) in current_boxes:
                cv2.rectangle(frame, (x1, y1), (x2, y2), (0, 255, 0), 2)

            if self.callback:
                ret, buffer = cv2.imencode('.jpg', frame, [int(cv2.IMWRITE_JPEG_QUALITY), 65])
                if ret:
                    b64_string = base64.b64encode(buffer).decode('utf-8')
                    self.callback("VIDEO_FRAME", b64_string)

            time.sleep(0.01)

        cap.release()
        print("🛑 모바일 AI 카메라 종료")