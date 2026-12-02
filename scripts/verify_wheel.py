"""Verify the installed wheel over real HTTP, including a persisted restart."""

import json
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import venv
from pathlib import Path


def main():
    root = Path(__file__).resolve().parents[1]
    qa = root / ".qa"
    qa.mkdir(exist_ok=True)
    wheels = list((root / "backend" / "dist").glob("*.whl"))
    assert len(wheels) == 1, "Expected one wheel"
    with tempfile.TemporaryDirectory(prefix="wheel-", dir=qa) as folder:
        temporary = Path(folder)
        environment = temporary / "environment"
        venv.EnvBuilder(with_pip=True).create(environment)
        python = environment / "bin" / "python"
        subprocess.run(
            [
                str(python),
                "-m",
                "pip",
                "--disable-pip-version-check",
                "install",
                "--constraint",
                str(root / "backend/requirements-dev.txt"),
                str(wheels[0]),
            ],
            check=True,
            cwd=temporary,
        )
        subprocess.run(
            [
                str(python),
                "-I",
                "-c",
                "import helpdesk,pathlib,sys; "
                "p=pathlib.Path(helpdesk.__file__).resolve(); "
                "assert 'site-packages' in p.parts; "
                "assert p.is_relative_to(pathlib.Path(sys.prefix)); "
                "print('PASS: installed import outside source tree')",
            ],
            check=True,
            cwd=temporary,
        )
        subprocess.run([str(python), "-m", "pip", "check"], check=True, cwd=temporary)
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        base = f"http://127.0.0.1:{port}"

        def request(path, payload=None, method=None, extra_headers=None):
            headers = {
                "Origin": base,
                "X-Requested-With": "Project100",
                **(extra_headers or {}),
            }
            if payload is not None:
                headers["Content-Type"] = "application/json"
            req = urllib.request.Request(
                base + path,
                data=json.dumps(payload).encode() if payload is not None else None,
                headers=headers,
                method=method,
            )
            with urllib.request.urlopen(req, timeout=5) as response:
                return None if response.status == 204 else json.load(response)

        def start():
            process = subprocess.Popen(
                [
                    str(python),
                    "-I",
                    "-m",
                    "helpdesk",
                    "--db",
                    str(temporary / "probe.sqlite"),
                    "--port",
                    str(port),
                    "--seed",
                ],
                cwd=temporary,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            for _ in range(100):
                if process.poll() is not None:
                    raise RuntimeError("Installed server failed to start")
                try:
                    request("/api/health")
                    return process
                except (urllib.error.URLError, TimeoutError):
                    time.sleep(0.05)
            process.terminate()
            process.wait(timeout=10)
            raise RuntimeError("Installed server not ready")

        def rejected(path, payload, status, method):
            try:
                request(path, payload, method=method)
            except urllib.error.HTTPError as error:
                with error:
                    assert error.code == status
                    return json.load(error)
            raise AssertionError("Expected guarded request to fail")

        process = start()
        try:
            assert len(request("/api/agents")) == 3
            assert request("/api/tickets")["total"] == 8
            body = {
                "title": "Installed synthetic ticket",
                "description": "Package fixture",
                "priority": "normal",
                "assigned_agent_id": None,
                "actor_agent_id": "a1",
            }
            created = request("/api/tickets", body)
            ticket_path = "/api/tickets/" + created["ticket"]["id"]
            assert created["ticket"]["revision"] == len(created["activity"]) == 1
            edited_body = {
                **body,
                "assigned_agent_id": "a3",
                "priority": "urgent",
                "expected_revision": 1,
            }
            edited = request(ticket_path, edited_body, method="PUT")
            assert edited["ticket"]["assigned_agent_name"] == "Demo Casey"
            assert edited["ticket"]["revision"] == 2
            current = request(
                ticket_path + "/comments",
                {
                    "body": "<script>Literal synthetic text</script>",
                    "expected_revision": 2,
                    "actor_agent_id": "a2",
                },
            )
            assert current["ticket"]["revision"] == 3
            assert (
                current["comments"][0]["body"]
                == "<script>Literal synthetic text</script>"
            )
            assert current["activity"][-1]["comment_id"] == current["comments"][0]["id"]
            for target in ["in_progress", "resolved", "closed"]:
                current = request(
                    ticket_path + "/status",
                    {
                        "status": target,
                        "expected_revision": current["ticket"]["revision"],
                        "actor_agent_id": "a3",
                    },
                    method="PATCH",
                )
            assert current["ticket"]["revision"] == len(current["activity"]) == 6
            assert (
                request(
                    ticket_path + "/status",
                    {
                        "status": "closed",
                        "expected_revision": 6,
                        "actor_agent_id": "a2",
                    },
                    method="PATCH",
                )
                == current
            )
            rejected(
                ticket_path + "/status",
                {"status": "resolved", "expected_revision": 6, "actor_agent_id": "a2"},
                422,
                "PATCH",
            )
            assert rejected(ticket_path, edited_body, 409, "PUT")["latest"] == current
            assert request(ticket_path) == current
            queue = request(
                "/api/tickets?q=Installed&assignee=a3&priority=urgent&status=closed&page_size=1"
            )
            assert queue["total"] == 1 and queue["items"] == [current["ticket"]]
            assert queue["summary"]["by_status"]["closed"] == 1
            assert queue["summary"]["active_count"] == 0
        finally:
            process.terminate()
            process.wait(timeout=10)
        process = start()
        try:
            assert request(ticket_path) == current
            assert request("/api/tickets")["total"] == 9
            reopened = request(
                ticket_path + "/status",
                {"status": "open", "expected_revision": 6, "actor_agent_id": "a1"},
                method="PATCH",
            )
            assert reopened["ticket"]["revision"] == len(reopened["activity"]) == 7
            assert reopened["comments"] == current["comments"]
            assert reopened["activity"][-1]["changes"] == [
                {"field": "status", "from_value": "closed", "to_value": "open"}
            ]
            queue = request("/api/tickets?q=Installed&status=open")
            assert queue["items"] == [reopened["ticket"]]
            assert queue["summary"]["active_count"] == 1
        finally:
            process.terminate()
            process.wait(timeout=10)
    print(
        "PASS: installed wheel, real HTTP ticket editing/assignment, "
        "plaintext comments, "
        "resolution and reopening, guarded atomic history, filtered queue and restart"
    )


if __name__ == "__main__":
    main()
