#!/usr/bin/env python3
"""Start the installed TAPD MCP with no network and a synthetic API."""
import os
import socket
from pathlib import Path
from unittest.mock import Mock
from urllib.parse import urlsplit

import requests

BASE = 'http://127.0.0.1:1'
ISSUE = '1168905005000000123'
assert os.getenv('TAPD_ACCESS_TOKEN') == 'placeholder-only'
assert os.getenv('TAPD_API_BASE_URL') == BASE


def no_network(*args, **kwargs):
    raise AssertionError('Offline test only')


socket.socket.connect = no_network
socket.socket.connect_ex = no_network
comments = []


def respond(method, url, **opts):
    assert url.startswith(BASE + '/')
    path = urlsplit(url).path
    params = opts.get('params') or opts.get('json') or {}
    if method == 'GET' and path == '/users/info':
        data = {'nick': '模拟用户'}
    elif method == 'GET' and path == '/workspaces/get_workspace_info':
        data = {'Workspace': {'id': '68905005', 'name': '模拟项目'}}
    elif method == 'GET' and path in ['/bugs', '/stories']:
        assert params['id'] == ISSUE and params['workspace_id'] == 68905005
        kind = 'Bug' if path == '/bugs' else 'Story'
        data = [{kind: {'id': ISSUE, 'workspace_id': '68905005', 'description': '说明'}}]
    elif method == 'GET' and path.endswith('/count'):
        data = {'count': 1}
    elif method == 'GET' and path == '/comments':
        assert params['entry_id'] == ISSUE and params['workspace_id'] == 68905005
        data = [{'Comment': c} for c in comments if c['entry_type'] in params['entry_type'].split('|')]
    elif method == 'POST' and path == '/comments':
        assert params['workspace_id'] == 68905005 and params['author'] == '模拟用户'
        assert params['entry_id'] == ISSUE
        assert params['description'] == '<p>换行<br />&lt;标签&gt;&amp; **示例**</p>'
        assert params['entry_type'] in ['stories', 'bug']
        item = dict(params, id='116890500500000123' + str(len(comments) + 1), created='2026-12-27 13:00:00')
        comments.append(item)
        data = {'Comment': item}
    else:
        raise AssertionError('Unexpected method')
    with Path(__file__).with_name('offline.log').open('a') as out:
        print(method, path, file=out)
    response = Mock()
    response.json.return_value = {'status': 1, 'data': data, 'info': 'success'}
    return response


requests.request = respond
# The MCP initializes the caller identity on import, so install the mocks first.
from mcp_server_tapd import server

server.client.check_new_task_mode = lambda *_: None
server.client.check_mini_project = lambda *_: False
server.main()
