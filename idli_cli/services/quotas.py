import json
import os
import subprocess
import tempfile
import urllib.request
import frappe
from frappe import _
from frappe.utils import now_datetime
from idli_cli.services.teleport import TeleportM2MService, tenant_user_id

QUOTA_TABLE = "idli_user_quotas"
DEFAULT_KEY = "__default__"
DEFAULT_MAX_APPS = 5

_TABLE_READY = False


def _seed_default_max_apps() -> int:
    try:
        gov_path = os.path.join(frappe.get_site_path(".."), "bench_governance.json")
        if os.path.exists(gov_path):
            with open(gov_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            val = int(data.get("global_limits", {}).get("default_max_apps", DEFAULT_MAX_APPS))
            if 0 <= val <= 100:
                return val
    except Exception:
        pass
    return DEFAULT_MAX_APPS


def ensure_quota_table():
    """Idempotently create idli_user_quotas in MariaDB and seed the __default__ row."""
    global _TABLE_READY
    if not _TABLE_READY:
        if not frappe.db.table_exists(QUOTA_TABLE):
            frappe.db.sql_ddl(
                f"""
                CREATE TABLE IF NOT EXISTS `{QUOTA_TABLE}` (
                    `user_key` VARCHAR(190) NOT NULL PRIMARY KEY,
                    `max_apps` INT NOT NULL DEFAULT 5,
                    `max_cpu_m` INT NOT NULL DEFAULT 0,
                    `max_mem_mi` INT NOT NULL DEFAULT 0,
                    `max_storage_gi` INT NOT NULL DEFAULT 0,
                    `max_replicas` INT NOT NULL DEFAULT 0,
                    `notes` VARCHAR(255) NOT NULL DEFAULT '',
                    `updated_by` VARCHAR(190) NOT NULL DEFAULT '',
                    `updated_at` DATETIME(6) NULL
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                """
            )
        _TABLE_READY = True

    existing = frappe.db.sql(
        f"SELECT user_key FROM `{QUOTA_TABLE}` WHERE user_key = %s LIMIT 1",
        (DEFAULT_KEY,),
    )
    if not existing:
        seed_apps = _seed_default_max_apps()
        frappe.db.sql(
            f"""
            INSERT IGNORE INTO `{QUOTA_TABLE}`
            (user_key, max_apps, max_cpu_m, max_mem_mi, max_storage_gi, max_replicas, notes, updated_by, updated_at)
            VALUES (%s, %s, 0, 0, 0, 0, %s, %s, %s)
            """,
            (DEFAULT_KEY, seed_apps, "Global default workspace limits", "System", now_datetime()),
        )
        frappe.db.commit()


def _bound_int(val, field_label: str, min_val: int, max_val: int) -> int:
    try:
        parsed = int(val)
    except (TypeError, ValueError):
        frappe.throw(_("{0} must be a valid integer").format(field_label), frappe.ValidationError)
    if parsed < min_val or parsed > max_val:
        frappe.throw(
            _("{0} must be between {1} and {2}").format(field_label, min_val, max_val),
            frappe.ValidationError,
        )
    return parsed


def _row_to_dict(row: dict) -> dict:
    return {
        "userKey": row.get("user_key", ""),
        "maxApps": int(row["max_apps"]) if row.get("max_apps") is not None else DEFAULT_MAX_APPS,
        "maxCpuM": int(row["max_cpu_m"]) if row.get("max_cpu_m") is not None else 0,
        "maxMemMi": int(row["max_mem_mi"]) if row.get("max_mem_mi") is not None else 0,
        "maxStorageGi": int(row["max_storage_gi"]) if row.get("max_storage_gi") is not None else 0,
        "maxReplicas": int(row["max_replicas"]) if row.get("max_replicas") is not None else 0,
        "notes": row.get("notes") or "",
        "updatedBy": row.get("updated_by") or "",
        "updatedAt": str(row.get("updated_at") or "") if row.get("updated_at") else "",
    }


def get_all_quota_rows() -> tuple[dict, dict[str, dict]]:
    """Return (defaults_dict, per_user_overrides_map keyed by lowercase user_key)."""
    ensure_quota_table()
    rows = frappe.db.sql(
        f"""
        SELECT user_key, max_apps, max_cpu_m, max_mem_mi, max_storage_gi, max_replicas, notes, updated_by, updated_at
        FROM `{QUOTA_TABLE}`
        """,
        as_dict=True,
    )
    defaults = {
        "userKey": DEFAULT_KEY,
        "maxApps": DEFAULT_MAX_APPS,
        "maxCpuM": 0,
        "maxMemMi": 0,
        "maxStorageGi": 0,
        "maxReplicas": 0,
        "notes": "",
        "updatedBy": "",
        "updatedAt": "",
    }
    overrides = {}
    for r in rows:
        item = _row_to_dict(r)
        key = (item["userKey"] or "").strip().lower()
        if key == DEFAULT_KEY:
            defaults = item
        elif key:
            overrides[key] = item
    return defaults, overrides


def get_default_quota() -> dict:
    defaults, _ = get_all_quota_rows()
    return defaults


def get_user_quota(
    user_identifier: str,
    email: str = "",
    defaults: dict = None,
    overrides: dict[str, dict] = None,
) -> dict:
    """Resolve effective quota for a user (custom override if set, else global default)."""
    if defaults is None or overrides is None:
        defaults, overrides = get_all_quota_rows()

    candidates = [
        (user_identifier or "").strip().lower(),
        (email or "").strip().lower(),
    ]
    override = None
    for k in candidates:
        if k and k in overrides:
            override = overrides[k]
            break

    if override:
        return {
            "maxApps": override["maxApps"],
            "isCustomQuota": True,
            "customMaxApps": override["maxApps"],
            "maxCpuM": override["maxCpuM"],
            "maxMemMi": override["maxMemMi"],
            "maxStorageGi": override["maxStorageGi"],
            "maxReplicas": override["maxReplicas"],
            "notes": override["notes"],
            "updatedBy": override["updatedBy"],
            "updatedAt": override["updatedAt"],
        }

    return {
        "maxApps": defaults["maxApps"],
        "isCustomQuota": False,
        "customMaxApps": None,
        "maxCpuM": defaults["maxCpuM"],
        "maxMemMi": defaults["maxMemMi"],
        "maxStorageGi": defaults["maxStorageGi"],
        "maxReplicas": defaults["maxReplicas"],
        "notes": "",
        "updatedBy": defaults["updatedBy"],
        "updatedAt": defaults["updatedAt"],
    }


def count_user_active_apps(user_identifier: str, email: str = "", user_id: str = "") -> int:
    """Count active saas-* namespaces owned by a user."""
    uid = user_id or tenant_user_id(email or user_identifier)
    owners = {v.strip().lower() for v in (user_identifier, email) if v and v.strip()}
    rows = frappe.get_all(
        "CLI-Namespace",
        filters={"status": "Active"},
        fields=["namespace_name", "owner_user"],
    )
    seen = set()
    for r in rows:
        ns = r.get("namespace_name") or ""
        if not ns.startswith("saas-"):
            continue
        owner_val = (r.get("owner_user") or "").strip().lower()
        if owner_val in owners or ns.startswith(f"saas-{uid}-"):
            seen.add(ns)
    return len(seen)


def set_user_quota(
    target_key: str,
    *,
    max_apps=None,
    max_cpu_m=None,
    max_mem_mi=None,
    max_storage_gi=None,
    max_replicas=None,
    notes=None,
    updated_by: str = "",
) -> dict:
    """Insert or update quota limits for a user (or __default__ for global defaults)."""
    ensure_quota_table()
    key = (target_key or "").strip().lower()
    if not key:
        frappe.throw(_("Target user key is required"), frappe.ValidationError)

    defaults, overrides = get_all_quota_rows()
    base = defaults if key == DEFAULT_KEY else overrides.get(key, defaults)

    next_apps = base["maxApps"] if max_apps is None or max_apps == "" else _bound_int(max_apps, "Max apps", 0, 100)
    next_cpu = base["maxCpuM"] if max_cpu_m is None or max_cpu_m == "" else _bound_int(max_cpu_m, "CPU limit (m)", 0, 64000)
    next_mem = base["maxMemMi"] if max_mem_mi is None or max_mem_mi == "" else _bound_int(max_mem_mi, "Memory limit (MiB)", 0, 262144)
    next_stor = base["maxStorageGi"] if max_storage_gi is None or max_storage_gi == "" else _bound_int(max_storage_gi, "Storage limit (GiB)", 0, 500)
    next_rep = base["maxReplicas"] if max_replicas is None or max_replicas == "" else _bound_int(max_replicas, "Max replicas", 0, 20)
    next_notes = (base.get("notes") or "") if notes is None else str(notes).strip()[:255]

    frappe.db.sql(
        f"""
        INSERT INTO `{QUOTA_TABLE}`
        (user_key, max_apps, max_cpu_m, max_mem_mi, max_storage_gi, max_replicas, notes, updated_by, updated_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        ON DUPLICATE KEY UPDATE
            max_apps = VALUES(max_apps),
            max_cpu_m = VALUES(max_cpu_m),
            max_mem_mi = VALUES(max_mem_mi),
            max_storage_gi = VALUES(max_storage_gi),
            max_replicas = VALUES(max_replicas),
            notes = VALUES(notes),
            updated_by = VALUES(updated_by),
            updated_at = VALUES(updated_at)
        """,
        (key, next_apps, next_cpu, next_mem, next_stor, next_rep, next_notes, (updated_by or "")[:190], now_datetime()),
    )
    frappe.db.commit()

    if key == DEFAULT_KEY:
        return get_default_quota()
    return get_user_quota(key, key)


def delete_user_quota(target_key: str):
    """Remove per-user quota override so the user inherits global defaults."""
    ensure_quota_table()
    key = (target_key or "").strip().lower()
    if not key or key == DEFAULT_KEY:
        return
    frappe.db.sql(f"DELETE FROM `{QUOTA_TABLE}` WHERE user_key = %s", (key,))
    frappe.db.commit()


def sync_saas_gateway_prune(user_id: str = "", email: str = "", slug: str = "", namespace: str = "", delete_user: bool = False):
    """Best-effort sync with idlistack-saas-api so deleted apps/users are pruned from state.json."""
    secret = (frappe.conf.get("idli_m2m_secret") or os.environ.get("IDLI_M2M_SECRET") or "").strip()
    if not secret:
        return
    base_url = (
        os.environ.get("IDLI_SAAS_API_URL")
        or frappe.conf.get("idli_saas_api_url")
        or "http://idlistack-saas-api.idlistack-saas.svc.cluster.local"
    ).strip().rstrip("/")
    payload = {
        "userId": user_id,
        "email": (email or "").strip().lower(),
        "slug": slug,
        "namespace": namespace,
        "deleteUser": bool(delete_user),
    }
    req = urllib.request.Request(
        f"{base_url}/api/v1/m2m/prune",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "X-IdliStack-M2M-Key": secret,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=5):
            pass
    except Exception as exc:
        frappe.logger().warning(f"idlistack-saas-api prune sync skipped: {exc}")


def sync_user_k8s_resource_quotas(svc: TeleportM2MService, owner_email: str, user_id: str, quota: dict) -> tuple[list[str], list[str]]:
    """Patch existing active saas-<uid>-* tenant-quota ResourceQuota objects in K3s when compute caps are set."""
    cpu_lim_m = int(quota.get("maxCpuM") or 0)
    mem_lim_mi = int(quota.get("maxMemMi") or 0)
    stor_gi = int(quota.get("maxStorageGi") or 0)
    if cpu_lim_m <= 0 and mem_lim_mi <= 0 and stor_gi <= 0:
        return [], []

    active_ns = frappe.get_all(
        "CLI-Namespace",
        filters={"status": "Active", "namespace_name": ["like", f"saas-{user_id}-%"]},
        pluck="namespace_name",
    )
    if not active_ns:
        return [], []

    synced = []
    warnings = []
    kubectl = svc._kubectl_bin()
    hard_patch = {}
    if cpu_lim_m > 0:
        hard_patch["limits.cpu"] = f"{cpu_lim_m}m"
        hard_patch["requests.cpu"] = f"{max(25, min(cpu_lim_m, int(cpu_lim_m * 0.6)))}m"
    if mem_lim_mi > 0:
        hard_patch["limits.memory"] = f"{mem_lim_mi}Mi"
        hard_patch["requests.memory"] = f"{max(32, min(mem_lim_mi, int(mem_lim_mi * 0.6)))}Mi"
    if stor_gi > 0:
        hard_patch["requests.storage"] = f"{stor_gi}Gi"

    patch_json = json.dumps({"spec": {"hard": hard_patch}})

    for ns in active_ns:
        fd = None
        tmp_kc = ""
        try:
            import base64
            minted = svc.mint_kubeconfig_only(
                user=owner_email,
                target_namespace=ns,
                user_id=user_id,
                ensure_user=True,
            )
            kc_yaml = base64.b64decode(minted["kubeconfig"]).decode("utf-8")
            fd, tmp_kc = tempfile.mkstemp(prefix="idli-rq-", suffix=".yaml")
            os.close(fd)
            with open(tmp_kc, "w", encoding="utf-8") as f:
                f.write(kc_yaml)

            chk = subprocess.run(
                [kubectl, "--kubeconfig", tmp_kc, "get", "resourcequota", "tenant-quota", "-n", ns],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                timeout=10,
            )
            if chk.returncode != 0:
                continue
            upd = subprocess.run(
                [kubectl, "--kubeconfig", tmp_kc, "patch", "resourcequota", "tenant-quota", "-n", ns, "--type=merge", "-p", patch_json],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                timeout=10,
            )
            if upd.returncode == 0:
                synced.append(ns)
            else:
                warnings.append(f"{ns}: {(upd.stderr or upd.stdout).strip()[:120]}")
        except Exception as exc:
            warnings.append(f"{ns}: {exc}")
        finally:
            if tmp_kc and os.path.exists(tmp_kc):
                sz = os.path.getsize(tmp_kc)
                with open(tmp_kc, "wb") as f:
                    f.write(b"\x00" * sz)
                os.remove(tmp_kc)

    return synced, warnings
