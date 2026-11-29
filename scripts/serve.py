"""Serve the repository directly. Also accepts the managed preview's flags."""
from argparse import ArgumentParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

parser = ArgumentParser()
parser.add_argument("--host", default="127.0.0.1")
parser.add_argument("--port", type=int, default=3000)
parser.add_argument("--strictPort", action="store_true")
options = parser.parse_args()

with ThreadingHTTPServer((options.host, options.port), SimpleHTTPRequestHandler) as server:
    print(f"MY ARCADE · http://{options.host}:{options.port}/", flush=True)
    server.serve_forever()
