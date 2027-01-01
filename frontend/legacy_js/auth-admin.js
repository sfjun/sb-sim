// =========================================================================
// auth-admin.js - 통합 로그인, 회원가입, 비밀번호 재설정, 회원관리 및 비행옵션 모달
// =========================================================================

window._gcsAirfieldGroups = [];
window._gcsAirfieldMap = {
    baseport: "기본비행장(비행장없음)",
    NONE: "기본비행장(비행장없음)",
    ALL: "전체 비행장"
};
window._regModalMode = "REGISTER"; // "REGISTER" | "RESET"

window.GCS_AUTH = {
    getToken: function () {
        return sessionStorage.getItem("gcs_auth_token") || "";
    },
    getUser: function () {
        try {
            return JSON.parse(sessionStorage.getItem("gcs_auth_user") || "null");
        } catch (_) {
            return null;
        }
    },
    isAdmin: function () {
        const u = window.GCS_AUTH.getUser();
        return Boolean(u && u.role === "ADMIN");
    }
};

window.syncAdminUiState = function () {
    const user = window.GCS_AUTH.getUser();
    const isAdmin = Boolean(user && user.role === "ADMIN");
    document.body.classList.toggle("is-admin", isAdmin);

    const loginBtn = document.getElementById("btnLogin");
    if (loginBtn) {
        if (user) {
            const icon = user.role === "ADMIN" ? "👑" : (user.role === "INSTRUCTOR" ? "🧭" : "🎓");
            loginBtn.textContent = icon + " " + user.name + " (로그아웃)";
            loginBtn.style.backgroundColor = isAdmin ? "#059669" : "#0284c7";
        } else {
            loginBtn.textContent = "로그인";
            loginBtn.style.backgroundColor = "#334155";
        }
    }
};

// -------------------------------------------------------------------------
// 1. 비행장 목록 조회 및 검색 필터링
// -------------------------------------------------------------------------
window.populateAirfieldSelectOptions = async function (selectIds) {
    const mergedMap = new Map();
    mergedMap.set("baseport", "기본비행장(비행장없음)");

    const topSelect = document.getElementById("drone-group-select");
    if (topSelect) {
        Array.from(topSelect.options).forEach(function (opt) {
            const val = (opt.value || "").trim();
            const txt = (opt.textContent || "").trim();
            if (!val || txt.includes("선택")) return;
            mergedMap.set(val, val === "baseport" ? "기본비행장(비행장없음)" : txt);
        });
    }

    try {
        const res = await fetch("/api/gcs/groups", { cache: "no-store" });
        if (res.ok) {
            const raw = await res.json();
            const list = Array.isArray(raw) ? raw : (Array.isArray(raw.groups) ? raw.groups : []);
            list.forEach(function (g) {
                const gid = String(g.group_id || g.id || "").trim();
                const gname = String(g.group_name || g.name || gid).trim();
                if (!gid) return;
                mergedMap.set(gid, gid === "baseport" ? "기본비행장(비행장없음)" : gname);
            });
        }
    } catch (_) { }

    window._gcsAirfieldGroups = [];
    window._gcsAirfieldMap = {
        baseport: "기본비행장(비행장없음)",
        NONE: "기본비행장(비행장없음)",
        ALL: "전체 비행장"
    };

    mergedMap.forEach(function (name, id) {
        window._gcsAirfieldGroups.push({ group_id: id, group_name: name });
        window._gcsAirfieldMap[id] = name;
    });

    (selectIds || []).forEach(function (id) {
        window.filterAirfieldSelect(id, "");
    });
};

window.filterAirfieldSelect = function (selectId, keyword) {
    const sel = document.getElementById(selectId);
    if (!sel) return;

    const kw = (keyword || "").trim().toLowerCase();
    const prevVal = sel.value || "baseport";
    sel.innerHTML = "";

    const sourceList = (window._gcsAirfieldGroups && window._gcsAirfieldGroups.length > 0)
        ? window._gcsAirfieldGroups
        : [{ group_id: "baseport", group_name: "기본비행장(비행장없음)" }];

    const filtered = kw
        ? sourceList.filter(function (g) {
            return g.group_name.toLowerCase().includes(kw) || g.group_id.toLowerCase().includes(kw);
        })
        : sourceList;

    if (filtered.length === 0) {
        const emptyOpt = document.createElement("option");
        emptyOpt.value = "baseport";
        emptyOpt.textContent = "검색 결과 없음";
        sel.appendChild(emptyOpt);
        return;
    }

    filtered.forEach(function (g) {
        const opt = document.createElement("option");
        opt.value = g.group_id;
        opt.textContent = g.group_name;
        sel.appendChild(opt);
    });

    if (Array.from(sel.options).some(function (o) { return o.value === prevVal; })) {
        sel.value = prevVal;
    } else {
        sel.selectedIndex = 0;
    }
};

// -------------------------------------------------------------------------
// 2. 통합 로그인 · 회원가입 · 비밀번호 재설정 모달 제어
// -------------------------------------------------------------------------
window.handleLogin = async function () {
    const curUser = window.GCS_AUTH.getUser();
    if (curUser) {
        if (!confirm("[" + curUser.name + "] 로그아웃 하시겠습니까?")) return;
        await fetch("/api/auth/logout", {
            method: "POST",
            headers: { "X-Admin-Token": window.GCS_AUTH.getToken() }
        }).catch(function () { });
        sessionStorage.removeItem("gcs_auth_token");
        sessionStorage.removeItem("gcs_auth_user");
        window.syncAdminUiState();
        return;
    }

    const modal = document.getElementById("gcs-auth-login-modal");
    if (modal) {
        modal.style.display = "flex";
        const idInput = document.getElementById("login-identifier");
        if (idInput) { idInput.value = ""; idInput.focus(); }
        const pwInput = document.getElementById("login-password");
        if (pwInput) pwInput.value = "";
    }
};

window.closeAuthLoginModal = function () {
    const modal = document.getElementById("gcs-auth-login-modal");
    if (modal) modal.style.display = "none";
};

window.submitMemberLogin = async function () {
    const identifier = (document.getElementById("login-identifier")?.value || "").trim();
    const password = (document.getElementById("login-password")?.value || "").trim();
    if (!identifier || !password) {
        alert("⚠️ 이메일/이름/전화번호와 비밀번호를 입력해 주세요.");
        return;
    }

    const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: identifier, password: password })
    });
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
        alert("⚠️ " + (data.detail || "로그인에 실패했습니다."));
        return;
    }

    sessionStorage.setItem("gcs_auth_token", data.token);
    sessionStorage.setItem("gcs_auth_user", JSON.stringify(data.user));
    window.closeAuthLoginModal();
    window.syncAdminUiState();
};

window.openRegisterModal = async function (mode) {
    window._regModalMode = mode || "REGISTER";
    window.closeAuthLoginModal();
    await window.populateAirfieldSelectOptions(["reg-airfield"]);

    const isReset = (window._regModalMode === "RESET");
    document.getElementById("reg-modal-title").textContent = isReset ? "🔑 비밀번호 재설정" : "📝 회원가입";
    document.getElementById("reg-reset-guide").style.display = isReset ? "block" : "none";
    document.getElementById("reg-role-row").style.display = isReset ? "none" : "block";
    document.getElementById("reg-airfield-row").style.display = isReset ? "none" : "block";
    document.getElementById("reg-pw-label").innerHTML = isReset
        ? '새 비밀번호 <span style="color:#f87171;">*</span>'
        : '비밀번호 <span style="color:#f87171;">*</span>';
    document.getElementById("reg-submit-btn").textContent = isReset ? "🔑 비밀번호 재설정" : "✅ 가입 완료";

    ["reg-name", "reg-email", "reg-password", "reg-password-confirm", "reg-phone", "reg-airfield-search"].forEach(function (id) {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });

    const modal = document.getElementById("gcs-register-modal");
    if (modal) modal.style.display = "flex";
    document.getElementById("reg-name")?.focus();
};

window.closeRegisterModal = function () {
    const modal = document.getElementById("gcs-register-modal");
    if (modal) modal.style.display = "none";
};

window.submitRegisterOrReset = async function () {
    const name = document.getElementById("reg-name").value.trim();
    const email = document.getElementById("reg-email").value.trim();
    const password = document.getElementById("reg-password").value.trim();
    const pwConfirm = document.getElementById("reg-password-confirm").value.trim();
    const phone = document.getElementById("reg-phone").value.trim();

    if (!name || !email || !password || !phone) {
        alert("⚠️ 이름, 이메일, 비밀번호, 전화번호를 모두 입력해 주세요.");
        return;
    }
    if (password !== pwConfirm) {
        alert("⚠️ 비밀번호와 비밀번호 확인이 일치하지 않습니다.");
        document.getElementById("reg-password-confirm").focus();
        return;
    }

    if (window._regModalMode === "RESET") {
        const res = await fetch("/api/auth/reset-password", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: name, email: email, phone: phone, new_password: password })
        });
        const data = await res.json().catch(function () { return {}; });
        if (!res.ok) {
            alert("⚠️ " + (data.detail || "비밀번호 재설정에 실패했습니다."));
            return;
        }
        alert("✅ 비밀번호가 재설정되었습니다. 새 비밀번호로 로그인해 주세요.");
        window.closeRegisterModal();
        window.handleLogin();
        return;
    }

    const role = document.querySelector('input[name="reg_member_role"]:checked')?.value || "USER";
    const airfield = document.getElementById("reg-airfield")?.value || "baseport";

    const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: role, name: name, email: email, password: password, phone: phone, airfield: airfield })
    });
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
        alert("⚠️ " + (data.detail || "회원가입에 실패했습니다."));
        return;
    }
    alert("✅ 회원가입이 완료되었습니다. 로그인해 주세요.");
    window.closeRegisterModal();
    window.handleLogin();
};
// -------------------------------------------------------------------------
// 3. 관리자 화면 메뉴 전환 및 회원관리 CRUD
// -------------------------------------------------------------------------
window.svSwitchAdminMenu = async function (menuKey) {
    const btnAir = document.getElementById("sv-admin-menu-airfield");
    const btnUsr = document.getElementById("sv-admin-menu-users");
    const secAir = document.getElementById("sv-admin-section-airfield");
    const secUsr = document.getElementById("sv-admin-section-users");
    if (btnAir) btnAir.classList.toggle("active", menuKey === "airfield");
    if (btnUsr) btnUsr.classList.toggle("active", menuKey === "users");
    if (secAir) secAir.style.display = (menuKey === "airfield") ? "flex" : "none";
    if (secUsr) secUsr.style.display = (menuKey === "users") ? "flex" : "none";
    if (menuKey === "users") {
        await window.populateAirfieldSelectOptions(["adm-user-airfield"]);
        await window.svRefreshAdminUserList();
    } else if (typeof window.svRefreshAdminAirfieldList === "function") {
        window.svRefreshAdminAirfieldList();
    }
};
window.svResetAdminMemberForm = function () {
    document.getElementById("adm-member-edit-id").value = "";
    document.getElementById("adm-user-role").value = "USER";
    document.getElementById("adm-user-name").value = "";
    document.getElementById("adm-user-email").value = "";
    document.getElementById("adm-user-password").value = "";
    document.getElementById("adm-user-phone").value = "";
    const searchEl = document.getElementById("adm-user-airfield-search");
    if (searchEl) searchEl.value = "";
    window.filterAirfieldSelect("adm-user-airfield", "");
    document.getElementById("adm-user-airfield").value = "baseport";
};
window.svRefreshAdminUserList = async function () {
    const tbody = document.getElementById("sv-admin-user-tbody");
    if (!tbody) return;
    await window.populateAirfieldSelectOptions(["adm-user-airfield"]);
    const filterRole = document.getElementById("adm-user-filter-role")?.value || "ALL";
    try {
        const res = await fetch("/api/admin/users?role=" + encodeURIComponent(filterRole), { cache: "no-store" });
        const data = await res.json();
        const users = Array.isArray(data.users) ? data.users : [];
        tbody.innerHTML = "";

        if (users.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:22px; color:#94a3b8;">등록된 회원이 없습니다.</td></tr>';
            return;
        }
        const roleMap = {
            USER: { label: "🎓 사용자", color: "#38bdf8", bg: "rgba(56,189,248,0.18)", border: "#0284c7" },
            INSTRUCTOR: { label: "🧭 교관", color: "#34d399", bg: "rgba(52,211,153,0.18)", border: "#059669" },
            ADMIN: { label: "👑 관리자", color: "#facc15", bg: "rgba(250,204,21,0.18)", border: "#ca8a04" }
        };
        users.forEach(function (u) {
            const tr = document.createElement("tr");
            tr.style.borderBottom = "1px solid #1e293b";
            const rInfo = roleMap[u.role] || { label: u.role || "", color: "#fff", bg: "#1e293b", border: "#475569" };
            const afKey = (!u.airfield || u.airfield === "NONE") ? "baseport" : u.airfield;
            const airfieldLabel = window._gcsAirfieldMap[afKey] || afKey;
            const tdRole = document.createElement("td");
            tdRole.style.padding = "9px 14px";
            const badge = document.createElement("span");
            badge.textContent = rInfo.label;
            badge.style.cssText = "padding:2px 7px; border-radius:4px; font-size:11px; font-weight:800; color:" + rInfo.color + "; background:" + rInfo.bg + "; border:1px solid " + rInfo.border + ";";
            tdRole.appendChild(badge);
            const tdName = document.createElement("td");
            tdName.style.cssText = "padding:9px 14px; font-weight:800; color:#ffffff;";
            tdName.textContent = u.name || "-";
            const tdEmail = document.createElement("td");
            tdEmail.style.cssText = "padding:9px 14px; color:#38bdf8;";
            tdEmail.textContent = u.email || "-";
            const tdPhone = document.createElement("td");
            tdPhone.style.cssText = "padding:9px 14px; font-family:Consolas,monospace; color:#cbd5e1;";
            tdPhone.textContent = u.phone || "-";
            const tdAir = document.createElement("td");
            tdAir.style.cssText = "padding:9px 14px; color:#34d399; font-weight:700;";
            tdAir.textContent = airfieldLabel;
            const tdAct = document.createElement("td");
            tdAct.style.cssText = "padding:9px 14px; text-align:right; white-space:nowrap;";
            const editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.textContent = "수정";
            editBtn.style.cssText = "background:#1e293b; color:#38bdf8; border:1px solid #475569; border-radius:4px; padding:3px 8px; font-size:11px; cursor:pointer; margin-right:4px;";
            editBtn.onclick = function () { window.svFillAdminUserForm(u); };
            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.textContent = "삭제";
            delBtn.style.cssText = "background:#7f1d1d; color:#fecaca; border:1px solid #ef4444; border-radius:4px; padding:3px 8px; font-size:11px; cursor:pointer;";
            delBtn.onclick = function () { window.svDeleteAdminUser(u.id, u.name); };
            tdAct.appendChild(editBtn);
            tdAct.appendChild(delBtn);
            tr.append(tdRole, tdName, tdEmail, tdPhone, tdAir, tdAct);
            tbody.appendChild(tr);
        });
    } catch (_) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:22px; color:#f87171;">회원 목록 조회 중 오류가 발생했습니다.</td></tr>';
    }
};
window.svFillAdminUserForm = function (user) {
    document.getElementById("adm-member-edit-id").value = user.id || "";
    document.getElementById("adm-user-role").value = user.role || "USER";
    document.getElementById("adm-user-name").value = user.name || "";
    document.getElementById("adm-user-email").value = user.email || "";
    document.getElementById("adm-user-password").value = "";
    document.getElementById("adm-user-phone").value = user.phone || "";
    const searchEl = document.getElementById("adm-user-airfield-search");
    if (searchEl) searchEl.value = "";
    window.filterAirfieldSelect("adm-user-airfield", "");
    const afVal = (!user.airfield || user.airfield === "NONE") ? "baseport" : user.airfield;
    document.getElementById("adm-user-airfield").value = afVal;
    document.getElementById("adm-user-name").focus();
};
window.svSubmitAdminUser = async function () {
    const editId = document.getElementById("adm-member-edit-id").value;
    const role = document.getElementById("adm-user-role").value;
    const name = document.getElementById("adm-user-name").value.trim();
    const email = document.getElementById("adm-user-email").value.trim();
    const password = document.getElementById("adm-user-password").value.trim();
    const phone = document.getElementById("adm-user-phone").value.trim();
    const airfield = document.getElementById("adm-user-airfield").value || "baseport";
    if (!name || !email || !phone) {
        alert("⚠️ 이름, 이메일, 전화번호를 모두 입력해 주세요.");
        return;
    }
    const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-Admin-Token": window.GCS_AUTH.getToken()
        },
        body: JSON.stringify({
            member_id: editId ? Number(editId) : null,
            role: role,
            name: name,
            email: email,
            password: password,
            phone: phone,
            airfield: airfield
        })
    });
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
        alert("⚠️ 저장 실패: " + (data.detail || res.status));
        return;
    }
    window.svResetAdminMemberForm();
    await window.svRefreshAdminUserList();
};
window.svDeleteAdminUser = async function (memberId, memberName) {
    if (!confirm("🗑️ [" + memberName + "] 회원을 삭제하시겠습니까?")) return;
    const res = await fetch("/api/admin/users/" + memberId, {
        method: "DELETE",
        headers: { "X-Admin-Token": window.GCS_AUTH.getToken() }
    });
    if (res.ok) {
        await window.svRefreshAdminUserList();
    } else {
        alert("⚠️ 삭제 권한이 없거나 오류가 발생했습니다.");
    }
};
// -------------------------------------------------------------------------
// 4. 우클릭 메뉴 비행옵션 플로팅 창 열기/닫기 및 드래그 이동
// -------------------------------------------------------------------------
window.openGcsFlightOptionsModal = function (e) {
    if (e) {
        e.stopPropagation();
        e.preventDefault();
    }
    const ctxMenu = document.getElementById("gcs_context_menu");
    if (ctxMenu) ctxMenu.style.display = "none";
    const modal = document.getElementById("gcs_flight_options_modal");
    if (!modal) return;
    if (e && typeof e.clientX === "number" && typeof e.clientY === "number") {
        const w = 345, h = 265;
        const left = Math.max(12, Math.min(window.innerWidth - w - 12, e.clientX - 40));
        const top = Math.max(56, Math.min(window.innerHeight - h - 12, e.clientY - 20));
        modal.style.transform = "none";
        modal.style.left = left + "px";
        modal.style.top = top + "px";
    }
    modal.style.display = "block";
};
window.closeGcsFlightOptionsModal = function () {
    const modal = document.getElementById("gcs_flight_options_modal");
    if (modal) modal.style.display = "none";
};
document.addEventListener("DOMContentLoaded", async function () {
    // 1) 세션 토큰 유효성 검증 및 UI 동기화
    const token = window.GCS_AUTH.getToken();
    if (token) {
        try {
            const res = await fetch("/api/auth/me", { headers: { "X-Admin-Token": token } });
            const data = await res.json();
            if (!data.logged_in) {
                sessionStorage.removeItem("gcs_auth_token");
                sessionStorage.removeItem("gcs_auth_user");
            }
        } catch (_) {
            sessionStorage.removeItem("gcs_auth_token");
            sessionStorage.removeItem("gcs_auth_user");
        }
    }
    window.syncAdminUiState();
    // 2) 비행옵션 플로팅 창 드래그 이동 바인딩
    const modal = document.getElementById("gcs_flight_options_modal");
    const header = document.getElementById("gcs_flight_options_header");
    if (modal && header) {
        let isDragging = false, startX = 0, startY = 0, origL = 0, origT = 0;
        header.addEventListener("mousedown", function (e) {
            if (e.target.tagName === "BUTTON") return;
            isDragging = true;
            const r = modal.getBoundingClientRect();
            startX = e.clientX;
            startY = e.clientY;
            origL = r.left;
            origT = r.top;
            modal.style.transform = "none";
            modal.style.left = origL + "px";
            modal.style.top = origT + "px";
            e.preventDefault();
        });
        document.addEventListener("mousemove", function (e) {
            if (!isDragging) return;
            const nextL = Math.max(8, Math.min(window.innerWidth - modal.offsetWidth - 8, origL + (e.clientX - startX)));
            const nextT = Math.max(48, Math.min(window.innerHeight - modal.offsetHeight - 8, origT + (e.clientY - startY)));
            modal.style.left = nextL + "px";
            modal.style.top = nextT + "px";
        });
        document.addEventListener("mouseup", function () {
            isDragging = false;
        });
    }
});