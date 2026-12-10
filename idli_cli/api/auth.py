import json
import secrets
import urllib.parse
import frappe
from frappe import _
from frappe.utils import add_to_date, get_datetime, now_datetime
from idli_cli.services.quotas import count_user_active_apps, get_user_quota
from idli_cli.services.teleport import TeleportM2MService, require_m2m_secret, tenant_user_id


def get_token_from_request(token=None):
    if token:
        return token.strip()
    if getattr(frappe.local, "request", None):
        try:
            cli_header = frappe.get_request_header("X-CLI-Token")
            if cli_header:
                return cli_header.strip()
            auth_header = frappe.get_request_header("Authorization")
            if auth_header:
                if auth_header.startswith("Token "):
                    return auth_header[6:].strip()
                if auth_header.lower().startswith("bearer "):
                    return auth_header[7:].strip()
        except Exception:
            pass
    return None


def _user_role(user_email: str) -> str:
    try:
        if "System Manager" in frappe.get_roles(user_email):
            return "admin"
    except Exception:
        pass
    return "user"


def _issue_session(user_email: str, device_id: str, client_version: str) -> tuple[str, str]:
    token = secrets.token_urlsafe(48)
    expires_at = add_to_date(now_datetime(), days=30)
    ip_addr = getattr(frappe.local, "request_ip", "127.0.0.1") or "127.0.0.1"

    session_doc = frappe.get_doc({
        "doctype": "CLI-User Session",
        "user": user_email,
        "session_token": token,
        "device_id": device_id,
        "ip_address": ip_addr,
        "client_version": client_version,
        "status": "Active",
        "expires_at": expires_at,
        "last_active": now_datetime(),
    })
    session_doc.insert(ignore_permissions=True)
    return token, str(expires_at)


@frappe.whitelist(allow_guest=True)
def login_portal(callback=None, device_id=None, client_version=None):
    """
    Browser-based login portal for IdliStack CLI.
    Redirects to the modern authentication & registration page (/cli_login).
    """
    params = {}
    if callback:
        params["callback"] = callback
    if device_id:
        params["device_id"] = device_id
    if client_version:
        params["client_version"] = client_version

    if frappe.session.user == "Guest":
        redirect_query = urllib.parse.urlencode(params)
        target = f"/cli_login?{redirect_query}" if redirect_query else "/cli_login"
        frappe.local.response["type"] = "redirect"
        frappe.local.response["location"] = target
        return

    user = frappe.session.user
    token, expires_at = _issue_session(user, device_id or "CLI-BrowserSession", client_version or "2.0.0")
    ip_addr = getattr(frappe.local, "request_ip", "127.0.0.1") or "127.0.0.1"

    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "user": user,
        "action": "login",
        "status": "Success",
        "ip_address": ip_addr,
        "timestamp": now_datetime(),
        "details": f"CLI user {user} authenticated via active browser session",
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    if callback:
        cb_params = urllib.parse.urlencode({
            "token": token,
            "user": user,
            "expires_at": expires_at,
        })
        separator = "&" if "?" in callback else "?"
        frappe.local.response["type"] = "redirect"
        frappe.local.response["location"] = f"{callback}{separator}{cb_params}"
        return

    redirect_query = urllib.parse.urlencode(params)
    frappe.local.response["type"] = "redirect"
    frappe.local.response["location"] = f"/cli_login?{redirect_query}" if redirect_query else "/cli_login"


def _create_frappe_user(email: str, password: str, full_name: str = "", role: str = "user") -> str:
    if not email or not password:
        frappe.throw(_("Email and password are required"), frappe.ValidationError)

    email = email.strip().lower()
    if len(password) < 6:
        frappe.throw(_("Password must be at least 6 characters"), frappe.ValidationError)

    if frappe.db.exists("User", email):
        frappe.throw(_("An account with email '{0}' already exists. Please sign in.").format(email), frappe.DuplicateEntryError)

    names = (full_name or "").strip().split(" ", 1)
    first_name = names[0] if names and names[0] else email.split("@")[0]
    last_name = names[1] if len(names) > 1 else ""

    roles = [{"role": "Desk User"}]
    if str(role or "").strip().lower() == "admin":
        roles.append({"role": "System Manager"})

    user_doc = frappe.get_doc({
        "doctype": "User",
        "email": email,
        "first_name": first_name,
        "last_name": last_name,
        "enabled": 1,
        "send_welcome_email": 0,
        "user_type": "System User",
        "roles": roles,
    })
    user_doc.insert(ignore_permissions=True)

    from frappe.utils.password import update_password
    update_password(email, password)
    return email


@frappe.whitelist(allow_guest=True)
def cli_register_api(email=None, password=None, full_name=None, device_id=None, client_version=None):
    """Creates a new user account in Frappe and provisions Teleport M2M identity."""
    email = _create_frappe_user(email, password, full_name or "")
    uid = tenant_user_id(email)
    TeleportM2MService().ensure_teleport_user(email, uid)

    token, expires_at = _issue_session(email, device_id or "CLI-WebRegister", client_version or "2.0.0")
    ip_addr = getattr(frappe.local, "request_ip", "127.0.0.1") or "127.0.0.1"

    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "user": email,
        "action": "login",
        "status": "Success",
        "ip_address": ip_addr,
        "timestamp": now_datetime(),
        "details": f"Account created in Frappe and Teleport tenant identity mapped (tenant={uid})",
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    quota = get_user_quota(email, email)
    return {
        "status": "success",
        "token": token,
        "user": email,
        "userId": uid,
        "email": email,
        "role": _user_role(email),
        "expires_at": expires_at,
        "maxApps": quota["maxApps"],
        "activeApps": 0,
    }


@frappe.whitelist(allow_guest=True)
def cli_login_api(username=None, password=None, device_id=None, client_version=None):
    """Authenticates a user in Frappe and syncs their Teleport tenant identity."""
    if not username or not password:
        frappe.throw(_("Username and password are required"), frappe.AuthenticationError)

    from frappe.utils.password import check_password
    try:
        user = check_password(username.strip().lower(), password)
    except Exception:
        try:
            user = check_password(username.strip(), password)
        except Exception:
            frappe.throw(_("Invalid email or password"), frappe.AuthenticationError)

    enabled = frappe.db.get_value("User", user, "enabled")
    if not enabled:
        frappe.throw(_("Account is disabled in Frappe"), frappe.AuthenticationError)

    uid = tenant_user_id(user)
    TeleportM2MService().ensure_teleport_user(user, uid)

    token, expires_at = _issue_session(user, device_id or "CLI-Direct", client_version or "2.0.0")
    ip_addr = getattr(frappe.local, "request_ip", "127.0.0.1") or "127.0.0.1"

    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "user": user,
        "action": "login",
        "status": "Success",
        "ip_address": ip_addr,
        "timestamp": now_datetime(),
        "details": f"User logged in via Frappe Auth (tenant={uid})",
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    is_sys_admin = _user_role(user) == "admin"
    filters = {"status": "Active"} if is_sys_admin else {"owner_user": user, "status": "Active"}
    namespaces = frappe.get_all("CLI-Namespace", filters=filters, pluck="namespace_name")
    user_email = (frappe.db.get_value("User", user, "email") or user).strip().lower()
    quota = get_user_quota(user, user_email)
    active_apps = count_user_active_apps(user, user_email, uid)

    return {
        "status": "success",
        "token": token,
        "user": user,
        "userId": uid,
        "email": user_email,
        "role": "admin" if is_sys_admin else "user",
        "expires_at": expires_at,
        "allowed_namespaces": namespaces,
        "maxApps": quota["maxApps"],
        "activeApps": active_apps,
    }


@frappe.whitelist(allow_guest=True)
def m2m_register(email=None, password=None, full_name=None):
    """Machine-to-Machine endpoint called exclusively by the SaaS Control Plane."""
    require_m2m_secret()
    res = cli_register_api(email=email, password=password, full_name=full_name, device_id="SaaS-ControlPlane", client_version="2.0.0")
    return res


@frappe.whitelist(allow_guest=True)
def m2m_login(email=None, username=None, password=None):
    """Machine-to-Machine login called exclusively by the SaaS Control Plane."""
    require_m2m_secret()
    return cli_login_api(username=email or username, password=password, device_id="SaaS-ControlPlane", client_version="2.0.0")


@frappe.whitelist(allow_guest=True)
def m2m_verify(token=None):
    """Machine-to-Machine session & Frappe User status verification."""
    require_m2m_secret()
    return verify_session(token=token)


def touch_session_last_active(session_name: str, prev_last_active=None):
    """Best-effort throttled update of session last_active so concurrent reads never deadlock MariaDB."""
    now_dt = now_datetime()
    if prev_last_active:
        try:
            if abs((now_dt - get_datetime(prev_last_active)).total_seconds()) < 60:
                return
        except Exception:
            pass
    try:
        frappe.db.set_value("CLI-User Session", session_name, "last_active", now_dt, update_modified=False)
        frappe.db.commit()
    except Exception:
        try:
            frappe.db.rollback()
        except Exception:
            pass


@frappe.whitelist(allow_guest=True)
def verify_session(token=None):
    """Verifies that a CLI session token is active, unexpired, and user is enabled."""
    session_token = get_token_from_request(token)
    if not session_token:
        frappe.throw(_("Missing session token"), frappe.AuthenticationError)

    sessions = frappe.get_all(
        "CLI-User Session",
        filters={"session_token": session_token, "status": "Active"},
        fields=["name", "user", "expires_at", "status", "last_active"],
    )
    if not sessions:
        frappe.throw(_("Invalid or expired session token"), frappe.AuthenticationError)

    session = sessions[0]
    if now_datetime() > session.expires_at:
        frappe.db.set_value("CLI-User Session", session.name, "status", "Expired")
        frappe.db.commit()
        frappe.throw(_("Session token has expired. Please log in again."), frappe.AuthenticationError)

    if not frappe.db.get_value("User", session.user, "enabled"):
        frappe.throw(_("Account has been disabled in Frappe"), frappe.AuthenticationError)

    touch_session_last_active(session.name, session.get("last_active"))

    uid = tenant_user_id(session.user)
    role = _user_role(session.user)
    user_email = (frappe.db.get_value("User", session.user, "email") or session.user).strip().lower()
    quota = get_user_quota(session.user, user_email)
    active_apps = count_user_active_apps(session.user, user_email, uid)
    filters = {"status": "Active"} if role == "admin" else {"owner_user": session.user, "status": "Active"}
    namespaces = frappe.get_all("CLI-Namespace", filters=filters, pluck="namespace_name")

    return {
        "valid": True,
        "user": session.user,
        "email": user_email,
        "userId": uid,
        "role": role,
        "allowed_namespaces": namespaces,
        "expires_at": str(session.expires_at),
        "maxApps": quota["maxApps"],
        "activeApps": active_apps,
        "quotaLeft": max(0, quota["maxApps"] - active_apps),
        "isCustomQuota": quota["isCustomQuota"],
        "maxCpuM": quota["maxCpuM"],
        "maxMemMi": quota["maxMemMi"],
        "maxStorageGi": quota["maxStorageGi"],
        "maxReplicas": quota["maxReplicas"],
    }


@frappe.whitelist(allow_guest=True)
def cli_logout(token=None):
    """Revokes the active CLI session token."""
    session_token = get_token_from_request(token)
    if not session_token:
        return {"status": "ok"}

    sessions = frappe.get_all(
        "CLI-User Session",
        filters={"session_token": session_token},
        fields=["name", "user"],
    )
    if sessions:
        frappe.db.set_value("CLI-User Session", sessions[0].name, "status", "Revoked")
        frappe.get_doc({
            "doctype": "CLI-Audit Log",
            "user": sessions[0].user,
            "action": "logout",
            "status": "Success",
            "ip_address": getattr(frappe.local, "request_ip", "127.0.0.1") or "127.0.0.1",
            "timestamp": now_datetime(),
            "details": "CLI user logged out",
        }).insert(ignore_permissions=True)
        frappe.db.commit()

    return {"status": "success", "message": _("Session revoked")}
