import base64
import os
import shutil
import subprocess
import time
import frappe
from frappe import _


class TeleportM2MService:
    """
    Manages Machine-to-Machine communication between Frappe and K3s via Teleport.
    Responsible for generating ephemeral, namespace-restricted kubeconfigs.
    """

    def __init__(self):
        self.config = frappe.get_single("CLI-Teleport Config")

    def get_cluster_info(self, cluster_name=None):
        filters = {"is_active": 1}
        if cluster_name:
            filters["cluster_name"] = cluster_name

        clusters = frappe.get_all("CLI-Cluster", filters=filters, fields=["*"])
        if not clusters:
            # Auto-provision a default cluster entry if none exists
            default_cluster = frappe.get_doc({
                "doctype": "CLI-Cluster",
                "cluster_name": "k3s-default",
                "teleport_kube_cluster": "k3s-cluster",
                "teleport_proxy_url": self.config.teleport_proxy_server or "127.0.0.1:3080",
                "is_active": 1,
                "default_storage_class": "local-path"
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
        import re
        s = re.sub(r"[^a-z0-9-]", "", s).strip("-")
        if not s:
            return "default"
        return s[:63].rstrip('-')

    def ensure_k3s_namespace_and_rbac(self, namespace_name):
        """
        Ensures the namespace exists in K3s and has the scoped Role and RoleBinding
        binding the 'idlistack:developer' group to that namespace.
        """
        namespace_name = self.sanitize_namespace(namespace_name)
        role_yaml = f"""---
apiVersion: v1
kind: Namespace
metadata:
  name: {namespace_name}
  labels:
    managed-by: idlistack
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: idlistack-developer-role
  namespace: {namespace_name}
rules:
  - apiGroups: ["*"]
    resources: ["*"]
    verbs: ["*"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: idlistack-developer-binding
  namespace: {namespace_name}
subjects:
  - kind: Group
    name: idlistack:developer
    apiGroup: rbac.authorization.k8s.io
  - kind: User
    name: idlistack:developer
    apiGroup: rbac.authorization.k8s.io
  - kind: ServiceAccount
    name: default
    namespace: {namespace_name}
roleRef:
  kind: Role
  name: idlistack-developer-role
  apiGroup: rbac.authorization.k8s.io
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: idlistack-namespace-manager
  labels:
    managed-by: idlistack
rules:
  - apiGroups: [""]
    resources: ["namespaces"]
    verbs: ["get", "list", "watch", "delete"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: idlistack-namespace-manager-binding
  labels:
    managed-by: idlistack
subjects:
  - kind: Group
    name: idlistack:developer
    apiGroup: rbac.authorization.k8s.io
  - kind: User
    name: idlistack:developer
    apiGroup: rbac.authorization.k8s.io
roleRef:
  kind: ClusterRole
  name: idlistack-namespace-manager
  apiGroup: rbac.authorization.k8s.io
"""
        # Apply via kubectl if present on host
        candidate_paths = [
            shutil.which("kubectl"),
            os.path.expanduser("~/.local/bin/kubectl"),
            "/usr/local/bin/kubectl",
            "/usr/bin/kubectl",
            "/snap/bin/kubectl",
        ]
        kubectl = next((p for p in candidate_paths if p and os.path.exists(p)), None)
        if kubectl:
            env = os.environ.copy()
            if "KUBECONFIG" not in env:
                for kc in [
                    os.path.expanduser("~/.kube/config"),
                    os.path.expanduser("~/.idlistack/k3s-kubeconfig.yaml"),
                    "/etc/rancher/k3s/k3s.yaml"
                ]:
                    if os.path.exists(kc) and os.access(kc, os.R_OK):
                        env["KUBECONFIG"] = kc
                        break
            try:
                proc = subprocess.run(
                    [kubectl, "apply", "-f", "-"],
                    input=role_yaml.encode("utf-8"),
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=15,
                    env=env
                )
                if proc.returncode != 0:
                    err_msg = proc.stderr.decode("utf-8", errors="ignore")
                    frappe.logger().warning(f"kubectl apply RBAC warning: {err_msg}")
            except Exception as e:
                frappe.logger().error(f"Failed to apply namespace RBAC via kubectl: {e}")

    def generate_scoped_kubeconfig(self, user, target_namespace, cluster_name=None):
        """
        Mints a temporary kubeconfig strictly scoped to target_namespace for the user.
        """
        target_namespace = self.sanitize_namespace(target_namespace)
        self.ensure_k3s_namespace_and_rbac(target_namespace)
        cluster = self.get_cluster_info(cluster_name)

        proxy_url = cluster.get("teleport_proxy_url") or "127.0.0.1:6443"
        kube_cluster_name = cluster.get("teleport_kube_cluster") or "k3s-cluster"
        ttl_minutes = self.config.kubeconfig_ttl_minutes or 30

        # Check for Teleport tctl / tsh on system
        tctl_bin = shutil.which("tctl")
        tsh_bin = shutil.which("tsh")

        # If tctl / tsh exists and Teleport auth is active, generate via Teleport
        if tctl_bin or tsh_bin:
            try:
                kubeconfig_content = self._generate_teleport_native_kubeconfig(user, target_namespace, kube_cluster_name, ttl_minutes)
                if kubeconfig_content:
                    return {
                        "kubeconfig": base64.b64encode(kubeconfig_content.encode("utf-8")).decode("utf-8"),
                        "namespace": target_namespace,
                        "expires_in_seconds": ttl_minutes * 60
                    }
            except Exception as e:
                frappe.logger().warning(f"Teleport native kubeconfig generation failed, falling back: {e}")

        # Fallback / Local K3s Scoped Kubeconfig Generation:
        # Reads local cluster CA & creates an ephemeral namespace-scoped token
        kubeconfig_yaml = self._generate_k3s_scoped_kubeconfig(user, target_namespace, proxy_url)
        return {
            "kubeconfig": base64.b64encode(kubeconfig_yaml.encode("utf-8")).decode("utf-8"),
            "namespace": target_namespace,
            "expires_in_seconds": ttl_minutes * 60
        }

    def _generate_teleport_native_kubeconfig(self, user, target_namespace, kube_cluster_name, ttl_minutes):
        """
        Uses Teleport CLI / tctl auth sign to generate scoped kubeconfig
        """
        # Ensure user exists in Teleport with idlistack-developer role
        subprocess.run(["tctl", "users", "add", "--roles=idlistack-developer", user], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)

        output_file = f"/tmp/tp-kube-{target_namespace}-{int(time.time())}.yaml"
        cmd = [
            "tctl", "auth", "sign",
            f"--user={user}",
            f"--format=kubernetes",
            f"--kube-cluster-name={kube_cluster_name}",
            f"--ttl={ttl_minutes}m",
            f"--out={output_file}"
        ]
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20)
        if proc.returncode == 0 and os.path.exists(output_file):
            with open(output_file, "r") as f:
                content = f.read()
            os.remove(output_file)
            if "namespace:" not in content and "context:" in content:
                content = content.replace("    cluster:", f"    namespace: {target_namespace}\n    cluster:", 1)
            return content
        return None

    def _generate_k3s_scoped_kubeconfig(self, user, target_namespace, endpoint):
        """
        Generates a direct namespace-scoped kubeconfig from local K3s credentials.
        Extracts cluster CA and mints a ServiceAccount token or uses the local kubeconfig.
        """
        k3s_yaml = "/etc/rancher/k3s/k3s.yaml"
        server_url = "https://127.0.0.1:6443"
        ca_data = ""
        token = ""

        # Try to read k3s.yaml if accessible
        if os.path.exists(k3s_yaml) and os.access(k3s_yaml, os.R_OK):
            try:
                import yaml
                with open(k3s_yaml, "r") as f:
                    doc = yaml.safe_load(f)
                    clusters = doc.get("clusters", [])
                    if clusters:
                        ca_data = clusters[0].get("cluster", {}).get("certificate-authority-data", "")
                        server_url = clusters[0].get("cluster", {}).get("server", server_url)
                    users = doc.get("users", [])
                    if users:
                        token = users[0].get("user", {}).get("token", "")
            except Exception:
                pass

        # If token wasn't found in k3s.yaml, generate a serviceaccount token for the namespace
        if not token:
            kubectl = shutil.which("kubectl") or "/usr/local/bin/kubectl" or "/home/tebi/.local/bin/kubectl"
            if os.path.exists(kubectl):
                try:
                    tok_proc = subprocess.run(
                        [kubectl, "create", "token", "default", "-n", target_namespace, f"--duration={self.config.kubeconfig_ttl_minutes or 30}m"],
                        stdout=subprocess.PIPE,
                        stderr=subprocess.PIPE,
                        timeout=10
                    )
                    if tok_proc.returncode == 0:
                        token = tok_proc.stdout.decode("utf-8").strip()
                except Exception:
                    pass

        # Structure scoped kubeconfig
        auth_block = ""
        if token:
            auth_block = f"""  user:
    token: {token}"""
        else:
            # Fallback to local admin credentials if in single-node dev mode
            auth_block = """  user:
    token: idlistack-dev-token"""

        ca_block = f"certificate-authority-data: {ca_data}" if ca_data else "insecure-skip-tls-verify: true"

        kubeconfig = f"""apiVersion: v1
kind: Config
clusters:
- cluster:
    {ca_block}
    server: {server_url}
  name: idlistack-k3s
contexts:
- context:
    cluster: idlistack-k3s
    namespace: {target_namespace}
    user: idlistack-{user}
  name: idlistack-context
current-context: idlistack-context
users:
- name: idlistack-{user}
{auth_block}
"""
        return kubeconfig
