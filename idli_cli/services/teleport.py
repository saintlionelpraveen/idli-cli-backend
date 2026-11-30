import base64
import hashlib
import hmac
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import frappe


TBOT_KUBECONFIG = os.environ.get("IDLI_TBOT_KUBECONFIG", "/home/tebi/.idlistack/tbot-kube/kubeconfig.yaml")
TELEPORT_CONFIG = os.environ.get("IDLI_TELEPORT_CONFIG", "/home/tebi/.idlistack/teleport.yaml")
TCTL_BIN = os.environ.get("IDLI_TCTL_BIN", "/home/tebi/.local/bin/tctl.real")


def tenant_user_id(email_or_user: str) -> str:
    """Return deterministic 9-char RFC-1123 safe tenant ID ('u' + 8 hex chars)."""
    norm = (email_or_user or "").strip().lower()
    digest = hashlib.sha256(norm.encode("utf-8")).hexdigest()[:8]
    return "u" + digest


def tenant_k8s_user(user_id: str) -> str:
    return f"saas-{user_id}"


def require_m2m_secret():
    """Enforce Machine-to-Machine shared secret on sensitive backend APIs."""
    expected = (frappe.conf.get("idli_m2m_secret") or os.environ.get("IDLI_M2M_SECRET") or "").strip()
    if not expected:
        frappe.throw("Server M2M secret is not configured", frappe.PermissionError)

    provided = ""
    if getattr(frappe.local, "request", None):
        provided = (frappe.get_request_header("X-IdliStack-M2M-Key") or "").strip()
    if not provided or not hmac.compare_digest(expected, provided):
        frappe.throw("Forbidden: Machine-to-Machine credentials required", frappe.PermissionError)


class TeleportM2MService:
    """
    Manages Machine-to-Machine communication between Frappe, Teleport, and K3s.
    Provisions tenant namespaces via Teleport Machine ID (tbot) and mints
    short-lived, namespace-scoped Teleport kubeconfigs for the SaaS Control Plane.
    """

    def __init__(self):
        try:
            self.config = frappe.get_single("CLI-Teleport Config")
        except Exception:
            self.config = frappe._dict({
                "kubeconfig_ttl_minutes": 10,
                "teleport_auth_server": "127.0.0.1:3025",
                "teleport_proxy_server": "10.20.20.197:3026",
            })

    def get_cluster_info(self, cluster_name=None):
        filters = {"is_active": 1}
        if cluster_name:
            filters["cluster_name"] = cluster_name

        clusters = frappe.get_all("CLI-Cluster", filters=filters, fields=["*"])
        if not clusters:
            default_cluster = frappe.get_doc({
                "doctype": "CLI-Cluster",
                "cluster_name": "k3s-default",
                "teleport_kube_cluster": "k3s-cluster",
                "teleport_proxy_url": "10.20.20.197:3026",
                "is_active": 1,
                "default_storage_class": "longhorn",
            })
            default_cluster.insert(ignore_permissions=True)
            frappe.db.commit()
            return default_cluster.as_dict()

        return clusters[0]

    @staticmethod
    def sanitize_namespace(raw: str) -> str:
        if not raw:
            return "default"
        s = str(raw).lower()
        s = s.replace("_", "-").replace(".", "-").replace(" ", "-")
        s = re.sub(r"[^a-z0-9-]", "", s).strip("-")
        if not s:
            return "default"
        return s[:63].rstrip("-")

    @staticmethod
    def _kubectl_bin() -> str:
        candidates = [
            shutil.which("kubectl"),
            os.path.expanduser("~/.local/bin/kubectl"),
            "/usr/local/bin/kubectl",
            "/usr/bin/kubectl",
            "/snap/bin/kubectl",
        ]
        found = next((p for p in candidates if p and os.path.exists(p)), None)
        if not found:
            raise RuntimeError("kubectl binary not found on host")
        return found

    @staticmethod
    def _tctl_bin() -> str:
        tctl_env = os.environ.get("IDLI_TCTL_BIN", TCTL_BIN)
        if os.path.exists(tctl_env):
            return tctl_env
        found = shutil.which("tctl.real") or shutil.which("tctl")
        if not found:
            raise RuntimeError("tctl binary not found on host")
        return found

    @staticmethod
    def _tbot_kubeconfig() -> str:
        kc = (os.environ.get("IDLI_TBOT_KUBECONFIG") or TBOT_KUBECONFIG).strip()
        if not os.path.exists(kc):
            raise RuntimeError(f"Teleport tbot kubeconfig not found at {kc}; ensure tbot sidecar/service is running")
        return kc

    @staticmethod
    def _signer_url() -> str:
        return (os.environ.get("IDLI_TELEPORT_SIGNER_URL") or frappe.conf.get("idli_teleport_signer_url") or "").strip().rstrip("/")

    @staticmethod
    def _m2m_secret() -> str:
        return (frappe.conf.get("idli_m2m_secret") or os.environ.get("IDLI_M2M_SECRET") or "").strip()

    def _post_signer(self, path: str, payload: dict) -> dict:
        """Call in-cluster Teleport signer sidecar over authenticated M2M HTTP."""
        base = self._signer_url()
        secret = self._m2m_secret()
        if not secret:
            raise RuntimeError("IDLI_M2M_SECRET / idli_m2m_secret is not configured for teleport signer")
        req = urllib.request.Request(
            f"{base}{path}",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "X-IdliStack-M2M-Key": secret,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="ignore")
            raise RuntimeError(f"Teleport signer {path} HTTP {exc.code}: {body}") from exc
        except urllib.error.URLError as exc:
            raise RuntimeError(f"Teleport signer {path} unreachable at {base}: {exc.reason}") from exc

    def ensure_teleport_user(self, email: str, user_id: str):
        """Idempotently register/update Teleport user with tenant-isolated K8s trait."""
        safe_email = email.strip().lower()
        if self._signer_url():
            self._post_signer("/v1/ensure-user", {"email": safe_email, "userId": user_id})
            return

        tctl = self._tctl_bin()
        tp_cfg = os.environ.get("IDLI_TELEPORT_CONFIG", TELEPORT_CONFIG)
        k8s_user = tenant_k8s_user(user_id)
        user_yaml = f"""kind: user
version: v2
metadata:
  name: {safe_email}
spec:
  roles:
  - idlistack-tenant-m2m
  traits:
    kubernetes_users:
    - {k8s_user}
"""
        proc = subprocess.run(
            [tctl, "--config", tp_cfg, "create", "-f"],
            input=user_yaml.encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=15,
        )
        if proc.returncode != 0:
            err = proc.stderr.decode("utf-8", errors="ignore")
            raise RuntimeError(f"failed to provision Teleport user {safe_email}: {err}")

    def ensure_tenant_namespace_rbac(self, user_id: str, slug: str, target_namespace: str):
        """Use Teleport tbot provisioner identity to create isolated namespace & RoleBinding."""
        expected_prefix = f"saas-{user_id}-"
        if not target_namespace.startswith(expected_prefix):
            raise ValueError(f"namespace {target_namespace} does not match tenant prefix {expected_prefix}")

        kubectl = self._kubectl_bin()
        tbot_kc = self._tbot_kubeconfig()
        k8s_user = tenant_k8s_user(user_id)

        # Wait if namespace is mid-deletion from a prior teardown
        for _ in range(30):
            chk = subprocess.run(
                [kubectl, "--kubeconfig", tbot_kc, "get", "ns", target_namespace, "-o", "jsonpath={.status.phase}"],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=10,
            )
            if chk.returncode != 0:
                break
            if chk.stdout.decode("utf-8", errors="ignore").strip() != "Terminating":
                break
            time.sleep(2)

        manifest = f"""apiVersion: v1
kind: Namespace
metadata:
  name: {target_namespace}
  labels:
    managed-by: idlistack-saas
    idlistack.io/tenant: {user_id}
    idlistack.io/app: {slug}
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: idlistack-tenant-deployer
  namespace: {target_namespace}
subjects:
- kind: User
  name: {k8s_user}
  apiGroup: rbac.authorization.k8s.io
roleRef:
  kind: ClusterRole
  name: idlistack-tenant-deployer
  apiGroup: rbac.authorization.k8s.io
"""
        proc = subprocess.run(
            [kubectl, "--kubeconfig", tbot_kc, "apply", "-f", "-"],
            input=manifest.encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=20,
        )
        if proc.returncode != 0:
            err = proc.stderr.decode("utf-8", errors="ignore")
            raise RuntimeError(f"Teleport provisioner failed to configure namespace RBAC: {err}")

    def delete_tenant_namespace(self, target_namespace: str):
        """Delete a tenant namespace via Teleport tbot provisioner."""
        if not target_namespace.startswith("saas-") or len(target_namespace) < 8:
            raise ValueError(f"refusing to delete non-tenant namespace {target_namespace}")
        kubectl = self._kubectl_bin()
        tbot_kc = self._tbot_kubeconfig()
        proc = subprocess.run(
            [kubectl, "--kubeconfig", tbot_kc, "delete", "namespace", target_namespace, "--wait=false", "--ignore-not-found"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=20,
        )
        if proc.returncode != 0:
            err = proc.stderr.decode("utf-8", errors="ignore")
            raise RuntimeError(f"failed to delete namespace {target_namespace} via Teleport: {err}")

    def _resolve_cluster_and_ttl(self, cluster_name=None):
        cluster = self.get_cluster_info(cluster_name)
        kube_cluster_name = cluster.get("teleport_kube_cluster") or "k3s-cluster"
        if kube_cluster_name in ("k3s-server", ""):
            kube_cluster_name = "k3s-cluster"
        ttl_minutes = min(int(self.config.kubeconfig_ttl_minutes or 10), 15)
        if ttl_minutes < 5:
            ttl_minutes = 10
        return kube_cluster_name, ttl_minutes

    def mint_kubeconfig_only(self, user, target_namespace, cluster_name=None, user_id=None, ensure_user=True):
        """
        Mint a short-lived (10m) Teleport Proxy kubeconfig scoped to the tenant's
        K8s user without altering namespace RBAC. Uses remote tp-signer sidecar when
        IDLI_TELEPORT_SIGNER_URL is configured, falling back to local tctl otherwise.
        """
        safe_email = (user or "").strip().lower()
        uid = user_id or tenant_user_id(safe_email)
        target_namespace = self.sanitize_namespace(target_namespace)

        if ensure_user:
            self.ensure_teleport_user(safe_email, uid)

        kube_cluster_name, ttl_minutes = self._resolve_cluster_and_ttl(cluster_name)

        if self._signer_url():
            res = self._post_signer("/v1/sign-kubeconfig", {
                "email": safe_email,
                "userId": uid,
                "kubeCluster": kube_cluster_name,
                "ttlMinutes": ttl_minutes,
            })
            b64 = (res.get("kubeconfig") or "").strip()
            if not b64:
                raise RuntimeError("Teleport signer returned empty kubeconfig")
            content = base64.b64decode(b64).decode("utf-8")
            expires_in = int(res.get("expires_in_seconds") or (ttl_minutes * 60))
        else:
            tctl = self._tctl_bin()
            tp_cfg = os.environ.get("IDLI_TELEPORT_CONFIG", TELEPORT_CONFIG)
            fd, output_file = tempfile.mkstemp(prefix="tp-m2m-", suffix=".yaml")
            os.close(fd)
            try:
                cmd = [
                    tctl,
                    "--config", tp_cfg,
                    "auth", "sign",
                    f"--user={safe_email}",
                    "--format=kubernetes",
                    f"--kube-cluster-name={kube_cluster_name}",
                    f"--ttl={ttl_minutes}m",
                    f"--out={output_file}",
                    "--overwrite",
                ]
                proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20)
                if proc.returncode != 0 or not os.path.exists(output_file):
                    err = proc.stderr.decode("utf-8", errors="ignore")
                    raise RuntimeError(f"Teleport auth sign failed: {err}")

                with open(output_file, "r", encoding="utf-8") as f:
                    content = f.read()
            finally:
                if os.path.exists(output_file):
                    size = os.path.getsize(output_file)
                    with open(output_file, "wb") as f:
                        f.write(b"\x00" * size)
                    os.remove(output_file)
            expires_in = ttl_minutes * 60

        if "namespace:" not in content and "context:" in content:
            content = content.replace("    cluster:", f"    namespace: {target_namespace}\n    cluster:", 1)

        return {
            "kubeconfig": base64.b64encode(content.encode("utf-8")).decode("utf-8"),
            "namespace": target_namespace,
            "user_id": uid,
            "expires_in_seconds": expires_in,
        }

    def generate_scoped_kubeconfig(self, user, target_namespace, cluster_name=None, user_id=None, slug=None):
        """
        Provision tenant namespace RBAC via tbot and mint a short-lived (10m)
        Teleport Proxy kubeconfig strictly scoped to that tenant's K8s user.
        """
        safe_email = (user or "").strip().lower()
        uid = user_id or tenant_user_id(safe_email)
        app_slug = slug or target_namespace.replace(f"saas-{uid}-", "", 1)
        target_namespace = self.sanitize_namespace(target_namespace)

        self.ensure_teleport_user(safe_email, uid)
        self.ensure_tenant_namespace_rbac(uid, app_slug, target_namespace)

        return self.mint_kubeconfig_only(
            user=safe_email,
            target_namespace=target_namespace,
            cluster_name=cluster_name,
            user_id=uid,
            ensure_user=False,
        )
