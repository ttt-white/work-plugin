"""A single local OpenSSH session; no shared keys, user hosts or daemon."""

import os
import pathlib
import socket
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor

with tempfile.TemporaryDirectory(prefix="terminal-test-") as d:
    os.chdir(d)
    for key in ("client", "server"):
        subprocess.run(
            ["/usr/bin/ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", key],
            check=True,
        )
    pathlib.Path("host").write_text(
        "terminal-test " + pathlib.Path("server.pub").read_text()
    )
    pathlib.Path("server.conf").write_text(f"""HostKey {d}/server
AuthorizedKeysFile {d}/client.pub
PidFile {d}/pid
AuthenticationMethods publickey
UsePAM no
PasswordAuthentication no
KbdInteractiveAuthentication no
DisableForwarding yes
PermitUserRC no
PrintMotd no
PermitTTY yes
LogLevel VERBOSE
ForceCommand test -t 0 && echo SSH:ready && IFS= read -r answer && echo "SSH:$answer"
""")
    with socket.socket() as listener, ThreadPoolExecutor(max_workers=1) as executor:
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)
        listener.settimeout(8)

        def serve():
            c, _ = listener.accept()
            with c:
                result = subprocess.run(
                    ["/usr/sbin/sshd", "-i", "-e", "-f", d + "/server.conf"],
                    stdin=c,
                    stdout=c,
                    timeout=12,
                    stderr=subprocess.PIPE,
                    check=False,
                )
                # Darwin sshd -i returns 255 on the client's normal SSH_MSG_DISCONNECT.
                # The client must still report success and the PTY must echo the test text.
                if result.returncode == 255 and b":11: disconnected by user" in result.stderr:
                    return
                result.check_returncode()

        server = executor.submit(serve)
        subprocess.run(
            [
                "/usr/bin/ssh",
                "-p",
                str(listener.getsockname()[1]),
                "-o",
                "HostKeyAlias=terminal-test",
                "-tt",
                "-F",
                "/dev/null",
                "-o",
                "UserKnownHostsFile=" + d + "/host",
                "-o",
                "StrictHostKeyChecking=yes",
                "-o",
                "BatchMode=yes",
                "-o",
                "IdentitiesOnly=yes",
                "-o",
                "IdentityAgent=none",
                "-i",
                d + "/client",
                "127.0.0.1",
                "true",
            ],
            timeout=12,
            check=True,
        )
        server.result()
