import json
import os
import frappe
from frappe.sessions import get_csrf_token


def get_context(context):
    context.no_cache = 1
    context.title = "IdliStack — Cloud Deployments & Workspace Console"
    context.show_sidebar = False
    context.no_header = True
    context.no_breadcrumbs = True

    bundle_js = os.path.join(
        frappe.get_app_path("idli_cli"), "public", "console", "console.js"
    )
    asset_version = "dev"
    try:
        if os.path.exists(bundle_js):
            asset_version = str(int(os.path.getmtime(bundle_js)))
    except Exception:
        pass

    context.asset_version = asset_version
    context.boot_json = json.dumps({
        "csrfToken": get_csrf_token() or "",
        "basePath": "/console",
        "siteOrigin": frappe.utils.get_url(),
        "cloudUrl": frappe.conf.get("idlistack_cloud_url") or "https://16.179.218.223.sslip.io",
        "frappeUser": frappe.session.user if frappe.session.user != "Guest" else "",
    })
