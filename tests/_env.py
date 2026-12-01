"""Shared settings for the LongDrive browser tests.

Environment variables (all optional):
  LONGDRIVE_URL   game URL served like GitHub Pages   (default http://localhost:8000/LongDrive/)
  CHROME          path to a Chrome/Chromium binary    (default: Playwright's bundled Chromium)
"""
import os, pathlib
ROOT = str(pathlib.Path(__file__).resolve().parent.parent)          # repository root
BASE = os.environ.get('LONGDRIVE_URL', 'http://localhost:8000/LongDrive/')
OUT = os.path.join(ROOT, 'tests', 'out')                              # screenshots (git-ignored)
os.makedirs(OUT, exist_ok=True)
_chrome = os.environ.get('CHROME')
LAUNCH = dict(args=['--no-sandbox'], **({'executable_path': _chrome} if _chrome else {}))
