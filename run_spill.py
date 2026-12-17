"""Start the local Spill stack with Docker Compose and host Ollama."""

import argparse
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import time
from urllib.request import urlopen
import webbrowser


ROOT = Path(__file__).resolve().parent
LOCAL_ENV = ROOT / "apps" / "web" / ".env.local"
APP_URL = "http://127.0.0.1:8080"
MAIL_URL = "http://127.0.0.1:8025"
ADMINER_URL = "http://127.0.0.1:8081"


def run(command, **options):
    return subprocess.run(command, cwd=ROOT, check=True, text=True, **options)


def wait_for(check, seconds, message):
    deadline = time.monotonic() + seconds
    while not check():
        if time.monotonic() >= deadline:
            raise RuntimeError(message)
        time.sleep(1)


def ensure_docker(docker):
    def engine_ready():
        try:
            return subprocess.run(
                [docker, "info", "--format", "{{.ServerVersion}}"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5,
            ).returncode == 0
        except subprocess.TimeoutExpired:
            return False

    if engine_ready():
        return
    desktop = Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Docker" / "Docker" / "Docker Desktop.exe"
    if os.name == "nt" and desktop.is_file():
        print("Waiting for Docker Desktop to start...", flush=True)
        subprocess.Popen([str(desktop)], creationflags=subprocess.CREATE_NO_WINDOW)
    wait_for(engine_ready, 90, "Docker did not become ready. Start the Docker engine and rerun the launcher.")


def ensure_local_config():
    example = (ROOT / ".env.example").read_text(encoding="utf-8")
    try:
        with LOCAL_ENV.open("x", encoding="utf-8") as config:
            config.write(example.replace("BETTER_AUTH_SECRET=\n", f"BETTER_AUTH_SECRET={secrets.token_urlsafe(32)}\n", 1))
    except FileExistsError:
        return
    print("Created apps/web/.env.local.", flush=True)


def get_json(url):
    try:
        with urlopen(url, timeout=2) as response:
            return json.load(response)
    except (OSError, ValueError):
        return None


def ensure_ollama(compose, settings, compose_env):
    address = f"127.0.0.1:{settings['SPILL_OLLAMA_PORT']}"
    tags_url = f"http://{address}/api/tags"
    models = {
        settings.get("SPILL_OLLAMA_TEXT_MODEL", "").strip() or "nemotron-3-nano:4b",
        settings.get("SPILL_OLLAMA_VISION_MODEL", "").strip() or "qwen3-vl:4b-instruct",
    }
    executable = shutil.which("ollama")
    if not executable and os.name == "nt" and os.environ.get("LOCALAPPDATA"):
        installed = Path(os.environ["LOCALAPPDATA"]) / "Programs" / "Ollama" / "ollama.exe"
        if installed.is_file():
            executable = str(installed)
    env = {**os.environ, "OLLAMA_HOST": address, "OLLAMA_NO_CLOUD": "1"}
    if settings.get("SPILL_OLLAMA_CPU_ONLY") == "1":
        env.update(CUDA_VISIBLE_DEVICES="-1", GGML_VK_VISIBLE_DEVICES="-1", OLLAMA_VULKAN="0")

    def require_ollama():
        if not executable:
            raise RuntimeError("Install Ollama to enable public posting, or rerun with --skip-ollama.")
        return executable

    if get_json(tags_url) is None:
        print(f"Starting Ollama on {address}...", flush=True)
        detach = {"start_new_session": True}
        if os.name == "nt":
            detach = {"creationflags": subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP}
        subprocess.Popen([require_ollama(), "serve"], env=env, stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **detach)
        wait_for(lambda: get_json(tags_url) is not None, 30, f"Ollama did not start on {address}.")

    installed_models = {model["name"] for model in get_json(tags_url)["models"]}
    for model in sorted(models - installed_models):
        print(f"Downloading Ollama model {model}...", flush=True)
        run([require_ollama(), "pull", model], env=env)

    check = (
        "fetch(`http://${process.env.SPILL_OLLAMA_HOST}:${process.env.SPILL_OLLAMA_PORT}/api/tags`,"
        " {signal: AbortSignal.timeout(4000)}).then(r => { process.exitCode = r.ok ? 0 : 1; })"
        ".catch(() => { process.exitCode = 1; });"
    )
    try:
        run([*compose, "exec", "-T", "web", "node", "-e", check], env=compose_env)
    except subprocess.CalledProcessError as error:
        raise RuntimeError(
            f"Spill is running at {APP_URL}, but its web container cannot reach host Ollama on port "
            f"{settings['SPILL_OLLAMA_PORT']}. Make Ollama reachable from Docker's host gateway and rerun."
        ) from error


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", action="store_true", help="add local demo accounts and sample data")
    parser.add_argument("--no-browser", action="store_true", help="print URLs without opening the browser")
    parser.add_argument("--skip-ollama", action="store_true", help="skip starting Ollama and checking moderation models")
    args = parser.parse_args()

    docker = shutil.which("docker")
    if not docker:
        raise RuntimeError("Install Docker with the Docker Compose plugin, then rerun the launcher.")
    ensure_docker(docker)
    ensure_local_config()

    compose = [docker, "compose", "--env-file", str(LOCAL_ENV), "--profile", "full", "--profile", "tools"]
    env = {"SPILL_POSTGRES_HOST_PORT": "15432", **os.environ, "SPILL_COMPOSE_AUTH_URL": APP_URL}
    result = run([*compose, "config", "--format", "json"], env=env, stdout=subprocess.PIPE)
    settings = json.loads(result.stdout)["services"]["web"]["environment"]
    if len(settings.get("BETTER_AUTH_SECRET") or "") < 32:
        raise RuntimeError("Set BETTER_AUTH_SECRET in apps/web/.env.local to a value of at least 32 characters.")
    if not args.skip_ollama:
        port = settings["SPILL_OLLAMA_PORT"]
        if not port.isdecimal() or not 1 <= int(port) <= 65535:
            raise RuntimeError("Set SPILL_OLLAMA_PORT to a port from 1 to 65535.")

    run([*compose, "up", "-d", "--wait", "--wait-timeout", "120", "postgres", "mailpit", "adminer"], env=env)
    run([*compose, "build", "web"], env=env)
    web_job = [*compose, "run", "--rm", "-T", "--no-deps", "web", "node"]
    run([*web_job, "scripts/migrate.mjs"], env=env)
    if args.seed:
        run([*web_job, "scripts/seed-demo.mjs"], env=env)
    run([*compose, "up", "-d", "--wait", "--wait-timeout", "120", "web", "proxy"], env=env)
    wait_for(lambda: get_json(f"{APP_URL}/api/health") == {"status": "ok", "mode": "live", "database": "ok"},
             30, "Spill's live health check did not pass through Nginx.")

    print(f"\nSpill       {APP_URL}\nAdmin desk  {APP_URL}/admin\nMailpit     {MAIL_URL}\nAdminer     {ADMINER_URL}", flush=True)
    if not args.skip_ollama:
        ensure_ollama(compose, settings, env)
    if not args.no_browser:
        webbrowser.open(APP_URL)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        raise SystemExit(f"Spill startup failed during {Path(error.cmd[0]).stem} (exit code {error.returncode}).") from None
    except (RuntimeError, OSError, ValueError) as error:
        raise SystemExit(f"Spill startup failed. {error}") from None
    except KeyboardInterrupt:
        raise SystemExit(130) from None
