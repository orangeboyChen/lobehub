# RC managed computers (experimental, off by default)

Use an isolated test installation first. Do not set `LOBE_RC_CONFIG` until the following prerequisites hold.
The patch registers personal devices, not workspace-wide devices. Each creation gets a fresh Workspace,
a device-specific Secret and separate home and Docker volumes. The environment and chat pickers pass the
new device to LobeHub's existing target selector. For a computer made in Devices, use its Bind Agent
action. The owner can explicitly reuse or reassign devices. Native bindings are routing preferences:
there is no hard per-agent access boundary within one account. Use a separate computer per agent and
separate accounts for mutually untrusted principals.

## Server prerequisites

- RC v0.67.1 Workspace CRD and controller, an isolated VM runtime, a storage class that retains data
  on suspension, and an image compatible with RC that includes the matching LobeHub CLI in PATH.
  The image must support `lh connect --managed` as a supervised service with /home/agent as its cwd.
  Pin an audited image by digest. Do not bake credentials into it.
- Configure the native Device Gateway (including DEVICE_GATEWAY_URL and DEVICE_GATEWAY_SERVICE_TOKEN)
  and its managed-device JWT verifier separately. The runner must reach the LobeHub managed token
  endpoint and the gateway through trusted HTTPS. Verify token renewal and reconnection on your gateway.
- Dedicated namespace, stable per installation. Use a dedicated service account, a short-lived projected
  API token and cluster CA mounted read-only at `/var/run/lobe-rc/{token,ca.crt}` in the server.
  Requests use https://kubernetes.default.svc. The namespace Role needs only get/create/patch/delete
  on `workspaces` in `workspaces.rc.ayaka.io` and create on core secrets. No Pod exec or Secret read/list.
  Limit access to this namespace to the provisioner and RC controllers. Use admission rules to allow
  only the approved images, runtime, Secret types and storage classes, disallow privileged host access
  and service account tokens, set quota and restrict guest networking. The guest has no provisioner
  credential. Users with guest access control that device's bootstrap identity.
- Configure identical server replicas. Never repoint the namespace or cluster for existing registrations.
  Keep account allowlisting in place until the user's computers have been removed. The CLI secret is
  unique per device and referenced only by the managed service. Keep API audit logging at metadata level
  for Secret operations and use encryption at rest.

## Configuration

Set the JSON below as the server-only environment variable `LOBE_RC_CONFIG`. These values are
deliberately non-routable examples. Replace every endpoint, image and class before testing.
Only profiles and Docker disk size are returned by the UI query. CPU, RAM and home storage are
picked together. The Docker cache size is a deployment policy. Per-owner quota counts suspended
and failed registrations too.

```json
{
  "dockerGiB": 12,
  "gateway": "https://gateway.example.invalid",
  "image": "registry.example.invalid/rc-runner@sha256:0000000000000000000000000000000000000000000000000000000000000000",
  "maxDevices": 2,
  "namespace": "rc-isolated",
  "runtimeClass": "example-vm",
  "server": "https://server.example.invalid",
  "storageClass": "example-persistent",
  "users": [
    "example-personal-user-id"
  ],
  "profiles": {
    "small": {
      "cpuCores": 1,
      "memoryGiB": 2,
      "storageGiB": 20
    },
    "medium": {
      "cpuCores": 2,
      "memoryGiB": 4,
      "storageGiB": 20
    },
    "large": {
      "cpuCores": 4,
      "memoryGiB": 8,
      "storageGiB": 40
    }
  }
}
```

## Acceptance in a disposable namespace

1. Check disabled and unauthorized accounts, and reject workspace or API-key management calls.
   With two allowed users, verify one cannot list, wake, resize, suspend, destroy or authenticate
   as the other's device. Keep cluster access out of the browser.
2. Open the personal agent environment picker, choose a profile and confirm. Create another machine
   for another agent. Check the selected IDs and home directories differ, and that the Gateway,
   not just RC readiness, reports each device online. Write distinct markers and build Docker images.
3. Pause when idle. Guest processes stop; subsequent dispatched work may wake the device.
   Confirm the pod exits and both volumes survive. Wake through the picker and check the markers
   and caches. While suspended, try a same-disk CPU/RAM change. RC must accept the patch.
   Storage is fixed at creation. Node-local volumes require their original node; requested capacity
   is not a hard quota on all provisioners.
4. Unbind the computer. In device details choose Manage, then Destroy and type the full device ID.
   Recheck until deletion completes. Verify Workspace, Secret and both PVCs are gone and check
   the storage class reclaim policy. Deleting a Workspace may permanently erase all data.
5. A timeout during creation leaves a registered handle. Inspect it and destroy before retrying.
   If the controller is unavailable, restore it and retry deletion. Check for orphaned resources
   on account deletion, lost database state or interrupted requests. This patch has no background
   sweeper. Drain all machines before disabling the feature.

CI runs the RC tests against a fake Kubernetes API after the patch series is applied.
No credentials, live control plane or production deployment are required.
