"""
cPanel "Setup Python App" entry point.
In Setup Python App use:  Application startup file = passenger_wsgi.py
                          Application Entry point  = application
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from server import application  # noqa: E402,F401
