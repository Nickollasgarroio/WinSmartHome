"""Cliente experimental para o modo sem PIN de TuyaOpen/src/system/netmgr/src/ap_netcfg.c."""
import hashlib
import json
import os
import socket
import ssl
import struct
import sys
import time
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

# Constantes públicas de interoperabilidade do perfil TuyaOpen sem PIN.
codec = AESGCM(hashlib.md5(b"OXLvslCvUxcTPLGO", usedforsecurity=False).digest())
HEADER = struct.Struct(">HIII")


def encode(seq, cmd, payload):
    header = HEADER.pack(0, seq, cmd, len(payload) + 28)
    nonce = os.urandom(12)
    return b"\0\0\x66\x99" + header + nonce + codec.encrypt(nonce, payload, header) + b"\0\0\x99\x66"


def receive(sock, expected):
    deadline = time.monotonic() + 10

    def read(size):
        data = bytearray()
        while len(data) < size:
            sock.settimeout(max(0.01, deadline - time.monotonic()))
            chunk = sock.recv(size - len(data))
            if not chunk:
                raise EOFError
            data.extend(chunk)
        return bytes(data)

    if read(4) != b"\0\0\x66\x99":
        raise ValueError
    header = read(14)
    version, _, cmd, length = HEADER.unpack(header)
    if version or cmd != expected or not 28 <= length <= 16384:
        raise ValueError
    payload = codec.decrypt(read(12), read(length - 12), header)
    if read(4) != b"\0\0\x99\x66":
        raise ValueError
    return payload


def pair(local, host, config, port=6668):
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.maximum_version = ssl.TLSVersion.TLSv1_2
    # Perfil PSK exclusivo, sem certificados X.509.
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    ctx.set_ciphers("kPSK+aPSK:!NULL:!RC4:!3DES")
    ctx.set_psk_client_callback(lambda hint: ("psk_identity", b"123456"))
    with socket.create_connection((host, port), 6, (local, 0)) as raw, ctx.wrap_socket(raw) as conn:
        def request(seq, cmd, obj):
            conn.sendall(encode(seq, cmd, json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()))
            response = receive(conn, cmd)
            if response[:4] != bytes(4):
                raise SystemExit(12)
            return response[4:].rstrip(b"\0")

        report = json.loads(request(1, 30, {"reqType":"get_wifi_list","data":{"cnt":30}}))
        if report["reqType"] != "wifi_list_rpt":
            raise ValueError
        if not any(n["ssid"] == config["ssid"] for n in report["data"]["wifi_list"]):
            raise SystemExit(11)
        try:
            request(2, 20, config)
        except (OSError, EOFError):
            raise SystemExit(13)


if __name__ == "__main__":
    try:
        pair(*sys.argv[1:], json.load(sys.stdin.buffer))
    except Exception:
        sys.exit(10)
