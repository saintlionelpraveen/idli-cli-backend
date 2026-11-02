import json
import secrets
import urllib.parse
import frappe
from frappe import _
from frappe.auth import LoginManager
from frappe.utils import add_to_date, now_datetime


def get_token_from_request(token=None):
    if token:
        return token.strip()
    if getattr(frappe.local, "request", None):
        try:
            cli_header = frappe.get_request_header("X-CLI-Token")
            if cli_header:
                return cli_header.strip()
            auth_header = frappe.get_request_header("Authorization")
            if auth_header and auth_header.startswith("Token "):
                return auth_header[6:].strip()
        except Exception:
            pass
    return None


@frappe.whitelist(allow_guest=True)
def login_portal(callback=None, device_id=None, client_version=None):
    """
    Browser-based login portal for IdliStack CLI.
    Redirects to the modern React authentication & registration page (/cli_login).
    If already authenticated in Frappe session, directly issues token and redirects to callback.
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

    # User is already logged in to Frappe
    user = frappe.session.user
    token = secrets.token_urlsafe(48)
    expires_at = add_to_date(now_datetime(), days=30)
    ip_addr = getattr(frappe.local, "request_ip", "127.0.0.1") or "127.0.0.1"

    session_doc = frappe.get_doc({
        "doctype": "CLI-User Session",
        "user": user,
        "session_token": token,
        "device_id": device_id or "CLI-BrowserSession",
        "ip_address": ip_addr,
        "client_version": client_version or "1.14.0",
        "status": "Active",
        "expires_at": expires_at,
        "last_active": now_datetime()
    })
    session_doc.insert(ignore_permissions=True)

    # Log to CLI-Audit Log
    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "user": user,
        "action": "login",
        "status": "Success",
        "ip_address": ip_addr,
        "timestamp": now_datetime(),
        "details": f"CLI user {user} authenticated via active browser session"
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    if callback:
        cb_params = urllib.parse.urlencode({
            "token": token,
            "user": user,
            "expires_at": str(expires_at)
        })
        separator = "&" if "?" in callback else "?"
        destination = f"{callback}{separator}{cb_params}"
        frappe.local.response["type"] = "redirect"
        frappe.local.response["location"] = destination
        return

    # Direct browser feedback if no callback URL supplied
    redirect_query = urllib.parse.urlencode(params)
    frappe.local.response["type"] = "redirect"
    frappe.local.response["location"] = f"/cli_login?{redirect_query}" if redirect_query else "/cli_login"


@frappe.whitelist(allow_guest=True)
def cli_register_api(email=None, password=None, full_name=None, device_id=None, client_version=None):
    """
    Creates a new user account dynamically in Frappe and returns an active CLI session token.
    """
    if not email or not password:
        frappe.throw(_("Email and password are required"), frappe.ValidationError)

    email = email.strip().lower()
    if frappe.db.exists("User", email):
        frappe.throw(_("An account with email '{0}' already exists. Please sign in.").format(email), frappe.DuplicateEntryError)

    names = (full_name or "").strip().split(" ", 1)
    first_name = names[0] if names else email.split("@")[0]
    last_name = names[1] if len(names) > 1 else ""

    user_doc = frappe.get_doc({
        "doctype": "User",
        "email": email,
        "first_name": first_name,
        "last_name": last_name,
        "enabled": 1,
        "send_welcome_email": 0,
        "user_type": "System User",
        "roles": [{"role": "Desk User"}]
    })
    user_doc.insert(ignore_permissions=True)

    from frappe.utils.password import update_password
    update_password(email, password)

    # Issue CLI-User Session
    token = secrets.token_urlsafe(48)
    expires_at = add_to_date(now_datetime(), days=30)
    ip_addr = getattr(frappe.local, "request_ip", "127.0.0.1") or "127.0.0.1"

    session_doc = frappe.get_doc({
        "doctype": "CLI-User Session",
        "user": email,
        "session_token": token,
        "device_id": device_id or "CLI-WebRegister",
        "ip_address": ip_addr,
        "client_version": client_version or "1.14.0",
        "status": "Active",
        "expires_at": expires_at,
        "last_active": now_datetime()
    })
    session_doc.insert(ignore_permissions=True)

    # Automatically provision default namespace for the user
    user_slug = email.split("@")[0].lower().replace(".", "-").replace("_", "-")
    default_ns = f"idlistack-{user_slug}"
    if not frappe.db.exists("CLI-Namespace", {"namespace_name": default_ns}):
        from idli_cli.services.teleport import TeleportM2MService
        svc = TeleportM2MService()
        cluster_info = svc.get_cluster_info()
        frappe.get_doc({
            "doctype": "CLI-Namespace",
            "namespace_name": default_ns,
            "cluster": cluster_info.get("name") or cluster_info.get("cluster_name") or "k3s-default",
            "owner_user": email,
            "status": "Active"
        }).insert(ignore_permissions=True)

    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "user": email,
        "action": "login",
        "status": "Success",
        "ip_address": ip_addr,
        "timestamp": now_datetime(),
        "details": f"Account created and dynamic session minted for {email}"
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    return {
        "status": "success",
        "token": token,
        "user": email,
        "expires_at": str(expires_at),
        "namespace": default_ns
    }


@frappe.whitelist(allow_guest=True)
def cli_login_api(username=None, password=None, device_id=None, client_version=None):
    """
    Direct terminal & React authentication API.
    """
    if not username or not password:
        frappe.throw(_("Username and password are required"), frappe.AuthenticationError)

    from frappe.utils.password import check_password
    try:
        user = check_password(username.strip(), password)
    except Exception:
        frappe.throw(_("Invalid username or password"), frappe.AuthenticationError)

    token = secrets.token_urlsafe(48)
    expires_at = add_to_date(now_datetime(), days=30)
    ip_addr = getattr(frappe.local, "request_ip", "127.0.0.1") or "127.0.0.1"

    session_doc = frappe.get_doc({
        "doctype": "CLI-User Session",
        "user": user,
        "session_token": token,
        "device_id": device_id or "CLI-Direct",
        "ip_address": ip_addr,
        "client_version": client_version or "1.14.0",
        "status": "Active",
        "expires_at": expires_at,
        "last_active": now_datetime()
    })
    session_doc.insert(ignore_permissions=True)

    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "user": user,
        "action": "login",
        "status": "Success",
        "ip_address": ip_addr,
        "timestamp": now_datetime(),
        "details": f"CLI login successful for user {user}"
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    # Get allowed namespaces
    is_sys_admin = "System Manager" in frappe.get_roles(user)
    if is_sys_admin:
        namespaces = frappe.get_all(
            "CLI-Namespace",
            filters={"status": "Active"},
            pluck="namespace_name"
        )
    else:
        namespaces = frappe.get_all(
            "CLI-Namespace",
            filters={"owner_user": user, "status": "Active"},
            pluck="namespace_name"
        )

    return {
        "status": "success",
        "token": token,
        "user": user,
        "expires_at": str(expires_at),
        "allowed_namespaces": namespaces
    }


@frappe.whitelist(allow_guest=True)
def verify_session(token=None):
    """
    Verifies that a CLI session token is active and valid.
    """
    session_token = get_token_from_request(token)
    if not session_token:
        frappe.throw(_("Missing session token"), frappe.AuthenticationError)

    sessions = frappe.get_all(
        "CLI-User Session",
        filters={"session_token": session_token, "status": "Active"},
        fields=["name", "user", "expires_at", "status"]
    )
    if not sessions:
        frappe.throw(_("Invalid or expired session token"), frappe.AuthenticationError)

    session = sessions[0]
    if now_datetime() > session.expires_at:
        frappe.db.set_value("CLI-User Session", session.name, "status", "Expired")
        frappe.db.commit()
        frappe.throw(_("Session token has expired. Please log in again."), frappe.AuthenticationError)

    # Update last active
    frappe.db.set_value("CLI-User Session", session.name, "last_active", now_datetime())
    frappe.db.commit()

    # Get allowed namespaces
    is_sys_admin = "System Manager" in frappe.get_roles(session.user)
    if is_sys_admin:
        namespaces = frappe.get_all(
            "CLI-Namespace",
            filters={"status": "Active"},
            pluck="namespace_name"
        )
    else:
        namespaces = frappe.get_all(
            "CLI-Namespace",
            filters={"owner_user": session.user, "status": "Active"},
            pluck="namespace_name"
        )

    return {
        "valid": True,
        "user": session.user,
        "allowed_namespaces": namespaces,
        "expires_at": str(session.expires_at)
    }


@frappe.whitelist(allow_guest=True)
def cli_logout(token=None):
    """
    Revokes the active CLI session token.
    """
    session_token = get_token_from_request(token)
    if not session_token:
        return {"status": "ok"}

    sessions = frappe.get_all(
        "CLI-User Session",
        filters={"session_token": session_token},
        fields=["name", "user"]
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
            "details": "CLI user logged out"
        }).insert(ignore_permissions=True)
        frappe.db.commit()

    return {"status": "success", "message": _("Session revoked")}
