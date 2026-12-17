import argparse
import ftplib
import getpass
import hashlib
import io
import json
from pathlib import Path
import re
import ssl
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import build_opener, HTTPRedirectHandler
import uuid


ROOT = Path(__file__).resolve().parents[2]
TOOLS = Path(__file__).resolve().parent
BASE_PATH = "/vladcapa"
OUT = ROOT / "out" / "spill-hostico" / BASE_PATH.removeprefix("/")
DESTINATION = "/home/rctcvope/public_html" + BASE_PATH
FTP_PATHS = {DESTINATION: "/", "/home/rctcvope/public_html": BASE_PATH,
             "/home/rctcvope": "/public_html" + BASE_PATH}
USER = "vladcapa@vegasoftware.ro"
URL = "https://vegasoftware.ro" + BASE_PATH + "/"
PRIVATE = ".spill-runtime"
DENY_RULE = b"Require all denied\n"
PROBE = b"SPILL private-runtime access check\n"
IDENTIFIER = re.compile(r"[a-zA-Z0-9._-]+", flags=re.ASCII)
RELEASE = re.compile(rb"[a-f0-9]{64}\n")


def build(distribution):
    OUT.mkdir(parents=True, exist_ok=True)
    if OUT.resolve() != OUT:
        raise RuntimeError("The local deployment output directory is redirected.")
    inputs = ["package.json", "package-lock.json", "docs/ai-moderation.md",
              "apps/web/package.json", "apps/web/tsconfig.json", "apps/web/next-env.d.ts",
              "apps/web/next.config.ts", "apps/web/public", "apps/web/src"]
    with tempfile.TemporaryDirectory(prefix="spill-build-") as directory:
        staging = Path(directory)
        source = staging / "source.tar"
        script = staging / "build.sh"
        package = staging / "release.tar.gz"
        script.write_bytes((TOOLS / "build.sh").read_bytes().replace(b"\r\n", b"\n"))
        with tarfile.open(source, "w") as archive:
            for entry in inputs:
                root = ROOT / entry
                if not root.exists():
                    raise RuntimeError(f"Missing build input: {entry}")
                paths = sorted(root.rglob("*")) if root.is_dir() else [root]
                for path in paths:
                    if path.is_symlink() or path.resolve() != path:
                        raise RuntimeError(f"Redirected build input: {path.name}")
                    if path.is_file() and not any(part.startswith(".") for part in path.relative_to(ROOT).parts):
                        info = archive.gettarinfo(str(path), arcname=path.relative_to(ROOT).as_posix())
                        info.mtime = 0
                        with path.open("rb") as stream:
                            archive.addfile(info, stream)

        wsl = ["wsl.exe", "--distribution", distribution, "--exec"]

        def linux_path(path):
            return subprocess.check_output([*wsl, "wslpath", "-a", path.as_posix()], text=True).strip()

        subprocess.run([*wsl, "bash", linux_path(script), linux_path(source),
                        linux_path(package)], check=True)
        files = validate_package(package)
        digest = sha_file(package)
        target = OUT / f"{digest}.tar.gz"
        if target.exists():
            if target.is_symlink() or sha_file(target) != digest:
                raise RuntimeError("An existing local archive does not match its release ID.")
        else:
            with package.open("rb") as source_stream, target.open("xb") as target_stream:
                while chunk := source_stream.read(1024 * 1024):
                    target_stream.write(chunk)
        (OUT / "package-files.txt").write_text("\n".join(sorted(files)) + "\n", encoding="utf-8")
    print(f"Production package: {target} ({len(files)} files, {target.stat().st_size:,} bytes)")
    return target


def validate_package(package):
    seen = set()
    files = set()
    built_base_path = None
    with tarfile.open(package, "r:gz") as archive:
        for item in archive:
            name = item.name.removeprefix("./")
            parts = name.split("/")
            if name in seen or name.startswith("/") or "\\" in name or ".." in parts or any(
                part == ".git" or part.startswith(".env") for part in parts
            ) or not (item.isfile() or item.isdir()) or name.endswith(".map"):
                raise RuntimeError("The release contains an unsafe entry or a development file.")
            seen.add(name)
            if item.isfile():
                files.add(name)
                if name == "apps/web/.next/routes-manifest.json":
                    built_base_path = json.load(archive.extractfile(item)).get("basePath")
    required = {"apps/web/server.js", "apps/web/.next/BUILD_ID", "docs/ai-moderation.md",
                "apps/web/public/brand/app-icon-192.png", "node_modules/mysql2/package.json"}
    if not required <= files or not any(name.startswith("apps/web/.next/static/") for name in files):
        raise RuntimeError("The release is missing runtime files or public assets.")
    if built_base_path != BASE_PATH:
        raise RuntimeError(f"The release must be built for {BASE_PATH}/.")
    return files


def sha_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


class FTPS(ftplib.FTP_TLS):
    def ntransfercmd(self, command, rest=None):
        connection, size = ftplib.FTP.ntransfercmd(self, command, rest)
        try:
            connection = self.context.wrap_socket(connection, server_hostname=self.host,
                                                  session=self.sock.session)
        except Exception:
            connection.close()
            raise
        return connection, size


def segment(name):
    if name in (".", "..") or not IDENTIFIER.fullmatch(name):
        raise RuntimeError("Refusing an unsafe remote path segment.")
    return name


def listing(ftp):
    result = {}
    for name, facts in ftp.mlsd(facts=["type", "size"]):
        kind = facts.get("type", "").lower()
        if kind in {"cdir", "pdir"}:
            continue
        segment(name)
        if name in result:
            raise RuntimeError("Ambiguous directory listing.")
        result[name] = kind
    return result


def folder(ftp, path):
    ftp.cwd("/")
    cursor = ""
    for name in filter(None, path.split("/")):
        segment(name)
        if listing(ftp).get(name) != "dir":
            raise RuntimeError(f"Remote path component is missing or is not a regular directory: {name}")
        ftp.cwd(name)
        cursor += f"/{name}"
        if ftp.pwd() != cursor:
            raise RuntimeError("The server resolved an unexpected FTP path.")
    if ftp.pwd() != path:
        raise RuntimeError("The FTP working directory does not match the verified destination.")


def checked_listing(ftp, allowed):
    entries = listing(ftp)
    for name, kind in entries.items():
        if allowed(name) != kind:
            raise RuntimeError(f"Unexpected remote entry {name!r} ({kind or 'unknown type'}). Review it in cPanel.")
    return entries


def read_small(ftp, name, maximum=16384):
    name = segment(name)
    result = io.BytesIO()

    def collect(data):
        if result.tell() + len(data) > maximum:
            raise RuntimeError(f"Remote control file {name} is too large.")
        result.write(data)

    ftp.retrbinary("RETR " + name, collect)
    return result.getvalue()


def remote_hash(ftp, name):
    digest = hashlib.sha256()
    ftp.retrbinary("RETR " + segment(name), digest.update)
    return digest.hexdigest()


def install(ftp, name, stream, digest, *, replace=False):
    name = segment(name)
    size = stream.seek(0, io.SEEK_END)
    stream.seek(0)
    temporary = segment(f"pending-{uuid.uuid4().hex}")
    try:
        entries = listing(ftp)
        if temporary in entries or (name in entries and (not replace or entries[name] != "file")):
            raise RuntimeError(f"Refusing to overwrite an unexpected entry: {name}")
        ftp.storbinary("STOR " + temporary, stream)
        if ftp.size(temporary) != size or remote_hash(ftp, temporary) != digest:
            raise RuntimeError("Transfer size or SHA-256 verification failed.")
        ftp.rename(temporary, name)
        return size
    except (OSError, EOFError, ftplib.Error, RuntimeError) as error:
        raise RuntimeError(f"Upload failed for {name}. A staged file may remain. {error}") from None


def install_bytes(ftp, name, data, *, replace=False):
    return install(ftp, name, io.BytesIO(data), hashlib.sha256(data).hexdigest(), replace=replace)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None


def http(path):
    with build_opener(NoRedirect()).open(URL + path, timeout=15) as response:
        return response.status, response.headers, response.read(2 * 1024 * 1024)


def expect_private(path, *, denied=False):
    try:
        http(path)
    except HTTPError as error:
        with error:
            if error.code == 403 or (not denied and error.code == 404):
                return
    raise RuntimeError(f"HTTP did not protect {path}.")


def verify_live(digest):
    for attempt in range(12):
        try:
            _, headers, body = http("api/health")
            health = json.loads(body)
            if headers.get("X-Spill-Release") == digest and health == {
                "status": "ok", "mode": "live", "database": "ok"
            }:
                break
        except (URLError, OSError, ValueError):
            pass
        if attempt == 11:
            raise RuntimeError("The new release did not report live database readiness over HTTPS.")
        time.sleep(5)

    _, _, homepage = http("")
    if b"<title>Spill" not in homepage:
        raise RuntimeError("The public homepage did not return the Spill application.")
    for suffix in (b"css", b"js"):
        asset = re.search(rb'["\x27](' + re.escape(BASE_PATH.encode()) +
                          rb'/_next/static/[^"\x27?]+\.' + suffix + rb')(?:[?"\x27])', homepage)
        if not asset:
            raise RuntimeError(f"No scoped {suffix.decode()} resource was found.")
        http(asset[1].decode().removeprefix(BASE_PATH + "/"))
    for path in ("brand/app-icon-192.png", "login", "api/auth/ok"):
        http(path)
    _, _, manifest = http("manifest.webmanifest")
    if json.loads(manifest).get("scope") != BASE_PATH + "/":
        raise RuntimeError(f"The manifest does not declare the {BASE_PATH}/ scope.")
    expect_private(f"{PRIVATE}/spill-server.cjs")
    expect_private(f"{PRIVATE}/{digest}.tar.gz")
    expect_private(".env")
    print(f"HTTPS verified: {URL} (release, database, homepage, login, manifest and assets)")


def private_kind(name):
    if name in {".htaccess", "probe.txt", "spill-server.cjs", "current"}:
        return "file"
    if re.fullmatch(r"[a-f0-9]{64}\.tar\.gz|pending-[a-f0-9]{32}", name):
        return "file"
    if re.fullmatch(r"[a-f0-9]{64}|extract-[a-zA-Z0-9]+", name):
        return "dir"


def publish(ftp, dest, package):
    def root_kind(name):
        return {".htaccess": "file", PRIVATE: "dir", "tmp": "dir"}.get(name)

    def tmp_kind(name):
        if name == "restart.txt" or re.fullmatch(r"pending-[a-f0-9]{32}", name):
            return "file"

    folder(ftp, dest)
    entries = checked_listing(ftp, root_kind)
    print(f"Remote destination verified against cPanel's FTP root: {DESTINATION} (FTP {dest})")
    print("Remote entries, including dotfiles: " + (", ".join(sorted(entries)) or "(empty)"))
    private = dest.rstrip("/") + "/" + PRIVATE
    restart = dest.rstrip("/") + "/tmp"
    transferred = []
    backup = OUT / "backups" / uuid.uuid4().hex

    def save(name, data):
        if data is not None:
            backup.mkdir(parents=True, exist_ok=True)
            (backup / name).write_bytes(data)

    def put(name, data, *, replace=False):
        for attempt in range(2):
            try:
                size = install_bytes(ftp, name, data, replace=replace)
                transferred.append((name, size))
                return
            except RuntimeError as error:
                if attempt or not ftp.sock:
                    raise
                print(f"{error} Retrying once.", file=sys.stderr)
                ftp.voidcmd("NOOP")

    if "tmp" in entries:
        folder(ftp, restart)
        tmp = checked_listing(ftp, tmp_kind)
        if "restart.txt" in tmp:
            save("restart.txt", read_small(ftp, "restart.txt"))
    else:
        folder(ftp, dest)
        ftp.mkd("tmp")
    if PRIVATE not in entries:
        folder(ftp, dest)
        ftp.mkd(PRIVATE)
    folder(ftp, private)
    existing = checked_listing(ftp, private_kind)
    if ".htaccess" not in existing:
        if existing:
            raise RuntimeError("Private runtime has files but its access rule is missing.")
        put(".htaccess", DENY_RULE)
    elif read_small(ftp, ".htaccess").replace(b"\r\n", b"\n").strip() != DENY_RULE.strip():
        raise RuntimeError("The private runtime's access rule differs from the deployment rule.")
    if "probe.txt" not in existing:
        put("probe.txt", PROBE)
    elif read_small(ftp, "probe.txt") != PROBE:
        raise RuntimeError("An unexpected access check file is present.")
    expect_private(f"{PRIVATE}/probe.txt", denied=True)

    launcher = (TOOLS / "spill-server.cjs").read_bytes()
    previous_launcher = read_small(ftp, "spill-server.cjs") if "spill-server.cjs" in existing else None
    previous_release = read_small(ftp, "current", 65) if "current" in existing else None
    if previous_release and not RELEASE.fullmatch(previous_release):
        raise RuntimeError("The existing release pointer is invalid.")
    digest = package.name.removesuffix(".tar.gz")
    pointer = digest.encode("ascii") + b"\n"
    save("current", previous_release)
    if previous_launcher != launcher:
        save("spill-server.cjs", previous_launcher)
        put("spill-server.cjs", launcher, replace=previous_launcher is not None)
    if package.name in existing:
        if remote_hash(ftp, package.name) != digest:
            raise RuntimeError("An existing archive has a mismatched release hash.")
        print("Reusing the verified remote release archive.")
    else:
        for attempt in range(2):
            try:
                with package.open("rb") as stream:
                    size = install(ftp, package.name, stream, digest)
                transferred.append((package.name, size))
                break
            except RuntimeError as error:
                if attempt or not ftp.sock:
                    raise
                print(f"{error} Retrying once.", file=sys.stderr)
                ftp.voidcmd("NOOP")
    if previous_release != pointer:
        put("current", pointer, replace=previous_release is not None)
    folder(ftp, restart)
    stamp = str(time.time_ns()).encode("ascii") + b"\n"
    put("restart.txt", stamp, replace="restart.txt" in listing(ftp))
    print(f"Transferred {len(transferred)} files, {sum(size for _, size in transferred):,} bytes.")
    for name, size in transferred:
        print(f"  {name} ({size:,} bytes)")
    if backup.exists():
        print(f"Previous control files saved to {backup}")
    try:
        verify_live(digest)
    except (RuntimeError, OSError, ValueError) as error:
        if previous_release and (previous_release != pointer or (
            previous_launcher is not None and previous_launcher != launcher
        )):
            folder(ftp, private)
            if previous_launcher and previous_launcher != launcher:
                put("spill-server.cjs", previous_launcher, replace=True)
            put("current", previous_release, replace=True)
            folder(ftp, restart)
            put("restart.txt", str(time.time_ns()).encode("ascii") + b"\n", replace=True)
            verify_live(previous_release.decode().strip())
            print("Previous release restored and verified.", file=sys.stderr)
        raise RuntimeError(f"Production verification failed: {error}") from None


def main():
    parser = argparse.ArgumentParser(description="Build and deploy SPILL to its authorized cPanel directory.")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--inspect", action="store_true")
    parser.add_argument("--host", default="glcv3.hostico.ro")
    parser.add_argument("--wsl-distribution", default="Ubuntu")
    parser.add_argument("--release", help="Retry with an existing local SHA-256 release")
    parser.add_argument("--verified-ftp-root", choices=FTP_PATHS)
    parser.add_argument("--runtime-ready", action="store_true")
    args = parser.parse_args()
    if args.dry_run and not args.inspect:
        build(args.wsl_distribution)
        print(f"Dry run: zero remote writes. Intended application root: {DESTINATION}")
        return
    if not sys.stdin.isatty() or not sys.stderr.isatty():
        raise RuntimeError("Run from an interactive Windows terminal for the masked FTP credential prompt.")
    root = args.verified_ftp_root or input("Enter the full FTP account root independently verified in cPanel: ").strip().rstrip("/")
    if root not in FTP_PATHS:
        raise RuntimeError("FTP account root does not match an authorized cPanel mapping.")
    if not args.inspect and not args.runtime_ready:
        raise RuntimeError("Run with -RuntimeReady after independently verifying the scoped Passenger app and production services.")
    if not re.fullmatch(r"[a-z0-9.-]+\.hostico\.ro", args.host):
        raise RuntimeError("Use the TLS hostname shown by Hostico's cPanel FTP configuration.")

    if args.inspect:
        package = None
    elif args.release:
        if not RELEASE.fullmatch(args.release.encode() + b"\n"):
            raise RuntimeError("Invalid local release ID.")
        package = OUT / f"{args.release}.tar.gz"
        if package.resolve() != package or not package.is_file() or sha_file(package) != args.release:
            raise RuntimeError("The specified local release could not be verified.")
        validate_package(package)
        print(f"Retrying the verified local release {package.name}.")
    else:
        package = build(args.wsl_distribution)
    tls = ssl.create_default_context()
    tls.minimum_version = ssl.TLSVersion.TLSv1_2
    with FTPS(context=tls, timeout=25) as ftp:
        ftp.connect(args.host, 21)
        ftp.auth()
        print(f"Explicit FTPS connected to {args.host}:21 ({ftp.sock.version()}).")
        password = getpass.getpass(f"FTPS password for {USER}: ")
        try:
            ftp.login(USER, password)
        except ftplib.Error:
            raise RuntimeError("FTPS authentication failed.") from None
        finally:
            del password
        ftp.prot_p()
        dest = FTP_PATHS[root]
        folder(ftp, dest)
        if args.inspect:
            print(f"Read-only inspection of {DESTINATION} (FTP {dest}): {listing(ftp)}")
        else:
            publish(ftp, dest, package)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, EOFError, ValueError, ftplib.Error, subprocess.CalledProcessError, tarfile.TarError) as error:
        sys.exit(f"FAIL: {error}")
