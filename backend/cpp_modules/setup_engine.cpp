#include <pybind11/pybind11.h>
#include <pybind11/stl.h>
#include <mavsdk/mavsdk.h>
#include <mavsdk/plugins/param/param.h>
#include <mavsdk/plugins/calibration/calibration.h>
#include <iostream>
#include <map>
#include <future>
#include <thread>
#include <chrono>

namespace py = pybind11;
using namespace mavsdk;

class QGCSetupEngine {
private:
    Mavsdk mavsdk;
    std::shared_ptr<System> system;
    std::unique_ptr<Param> param;
    std::unique_ptr<Calibration> calibration;

public:
    QGCSetupEngine() {}

    // 1. 드론 연결 (SITL 또는 실제 기체)
    bool connect(const std::string& connection_url) {
        ConnectionResult connection_result = mavsdk.add_any_connection(connection_url);
        if (connection_result != ConnectionResult::Success) {
            std::cerr << "연결 실패: " << connection_result << std::endl;
            return false;
        }

        std::cout << "기체 연결 대기 중..." << std::endl;
        std::this_thread::sleep_for(std::chrono::seconds(3));
        
        if (mavsdk.systems().empty()) {
            std::cerr << "타임아웃: 기체를 찾을 수 없습니다." << std::endl;
            return false;
        }

        system = mavsdk.systems().front();
        param = std::make_unique<Param>(system);
        calibration = std::make_unique<Calibration>(system);
        
        std::cout << "아두파일럿 셋업 엔진 연결 완료!" << std::endl;
        return true;
    }

    // 2. 전체 파라미터 가져오기 (QGC Parameter 탭 호환)
    std::map<std::string, float> get_all_params() {
        std::map<std::string, float> param_map;
        
        if (!param) return param_map;

        auto result = param->get_all_params();
        
        // Float 파라미터 매핑
        for (const auto& p : result.float_params) {
            param_map[p.name] = p.value;
        }
        // Int 파라미터 매핑 (Float으로 통합하여 파이썬 전달)
        for (const auto& p : result.int_params) {
            param_map[p.name] = static_cast<float>(p.value);
        }

        return param_map;
    }

    // 3. 단일 파라미터 설정
    bool set_param_float(const std::string& name, float value) {
        if (!param) return false;
        return param->set_param_float(name, value) == Param::Result::Success;
    }

    bool set_param_int(const std::string& name, int value) {
        if (!param) return false;
        return param->set_param_int(name, value) == Param::Result::Success;
    }

    // 4. 자이로 센서 캘리브레이션 (QGC Sensors 탭 호환)
    std::string calibrate_gyro() {
        if (!calibration) return "Error: Calibration module not initialized";

        std::string progress_status = "Started";
        calibration->calibrate_gyro_async([&progress_status](Calibration::Result result, Calibration::ProgressData progress) {
            if (result == Calibration::Result::Success) {
                progress_status = "Success";
            } else if (result != Calibration::Result::Next) {
                progress_status = "Failed";
            }
        });

        std::this_thread::sleep_for(std::chrono::seconds(5));
        return progress_status;
    }

    // 5. [추가] 수평 기준점(Level Horizon) 캘리브레이션
    std::string calibrate_level_horizon() {
        if (!calibration) return "Error: Calibration module not initialized";

        std::string progress_status = "Started";
        calibration->calibrate_level_horizon_async([&progress_status](Calibration::Result result, Calibration::ProgressData progress) {
            if (result == Calibration::Result::Success) {
                progress_status = "Success";
            } else if (result != Calibration::Result::Next) {
                progress_status = "Failed";
            }
        });

        std::this_thread::sleep_for(std::chrono::seconds(4));
        return progress_status;
    }
};



// 파이썬 모듈 바인딩 (Pybind11)[cite: 1]
PYBIND11_MODULE(ardupilot_setup, m) {[cite: 1]
    m.doc() = "QGroundControl Setup Engine Module using MAVSDK-C++";[cite: 1]

    py::class_<QGCSetupEngine>(m, "QGCSetupEngine")[cite: 1]
        .def(py::init<>())[cite: 1]
        .def("connect", &QGCSetupEngine::connect, "Connect to the drone")[cite: 1]
        .def("get_all_params", &QGCSetupEngine::get_all_params, "Get all Ardupilot parameters")[cite: 1]
        .def("set_param_float", &QGCSetupEngine::set_param_float, "Set a float parameter")[cite: 1]
        .def("set_param_int", &QGCSetupEngine::set_param_int, "Set an int parameter")[cite: 1]
        .def("calibrate_gyro", &QGCSetupEngine::calibrate_gyro, "Calibrate Gyroscope")[cite: 1]
        .def("calibrate_level_horizon", &QGCSetupEngine::calibrate_level_horizon, "Calibrate Level Horizon"); // 추가
}