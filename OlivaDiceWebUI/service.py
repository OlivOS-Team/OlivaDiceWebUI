"""Validated, narrow access to the live OlivaDiceCore state."""

import datetime
import hashlib
import importlib
import importlib.util
import json
import math
import os
import re
import sys
import threading
import time
from contextlib import nullcontext
from pathlib import Path

from . import reply_fields

LOCK = threading.RLock()
_HELP_DIR_CACHE = {}
ONLINE_STATUS_URL = 'https://api.oliva.icu/info/'
ONLINE_STATUS_TTL = 2 * 60 * 60
ONLINE_STATUS_ERROR_TTL = 5 * 60
_ONLINE_STATUS_LOCK = threading.Lock()
_ONLINE_STATUS_CACHE = {'value': None, 'expires': 0.0}
REPLY_NOTES = json.loads(Path(__file__).with_name('reply_notes.json').read_text(encoding='utf-8'))
SWITCH_NOTES = json.loads(Path(__file__).with_name('switch_notes.json').read_text(encoding='utf-8'))

# Section, label, lower bound, upper bound, description. Keep aligned with
# OlivaDiceCore.console.dictConsoleSwitchTemplate rather than duplicating state.
SWITCHES = {
    'globalEnable': ('运行', '全局开关', 0, 1, ''),
    'initLazyLoad': ('运行', '启动时按需加载', 0, 1, '仅全局生效，修改后下次插件重载时应用。'),
    'userConfigCount': ('运行', '用户记录刷写计数', 1, 100000, ''),
    'pulseInterval': ('运行', '心跳间隔（秒）', 1, 86400, ''),
    'autoAcceptGroupAdd': ('接入', '自动同意入群邀请', 0, 1, ''),
    'autoAcceptFriendAdd': ('接入', '自动同意好友请求', 0, 1, ''),
    'recordBotJoinGroup': ('接入', '记录机器人入群', 0, 1, ''),
    'disableReplyPrivate': ('接入', '关闭私聊回复', 0, 1, ''),
    'disablePrivate': ('接入', '关闭私聊处理', 0, 1, ''),
    'messageFliterMode': ('消息', '消息过滤模式', 0, 3, ''),
    'messageSplitGate': ('消息', '消息分页阈值', 1, 100000, '超过此长度时分页'),
    'messageSplitPageLimit': ('消息', '最多分页数', 1, 1000, ''),
    'messageSplitDelay': ('消息', '分页间隔（毫秒）', 0, 60000, ''),
    'messageSplitAutoShowPage': ('消息', '自动显示分页', 0, 1, ''),
    'messageSplitManualShowPage': ('消息', '手动显示分页', 0, 1, ''),
    'largeRollLimit': ('掷骰', '大规模掷骰上限', 1, 100000, ''),
    'multiRollDetail': ('掷骰', '显示多轮掷骰详情', 0, 1, ''),
    'checkTargetDetail': ('掷骰', '显示检定目标表达式详情', 0, 1, ''),
    'randomMode': ('掷骰', '随机模式', 0, 1, ''),
    'drawRecommendMode': ('牌堆与帮助', '抽牌推荐模式', 0, 1, ''),
    'drawListMode': ('牌堆与帮助', '牌堆列表模式', 0, 3, ''),
    'helpRecommendGate': ('牌堆与帮助', '帮助推荐阈值', 0, 100000, ''),
    'censorMode': ('内容与默认值', '内容审查模式', 0, 1, ''),
    'censorMatchMode': ('内容与默认值', '内容审查匹配模式', 0, 1, ''),
    'defaultShowDefault': ('内容与默认值', '默认显示技能值', 0, 1, ''),
    'defaultAutoSn': ('内容与默认值', '默认自动群名片', 0, 1, ''),
    'forceMarkdownReply': ('接入', '是否使用markdown回复词', 0, 1, '仅 QQ 官方机器人有效'),
    'portEnable': ('导入导出', '启用端口功能', 0, 1, ''),
    'portCodeTTL': ('导入导出', '端口验证码有效期（秒）', 0, 2592000, ''),
    'portSplitGate': ('导入导出', '端口分页阈值', 1, 100000, ''),
    'portExportFileLimit': ('导入导出', '端口导出文件上限', -100000, 1000, ''),
}


class InvalidInput(ValueError):
    pass


def _core():
    import OlivaDiceCore
    return OlivaDiceCore


def _io_lock():
    # WebUI 先持有 LOCK，再进入 Core 的共享可重入锁；旧版仅使用 LOCK。
    return getattr(getattr(_core(), 'lazyDataStore', None), 'ioLock', None) or nullcontext()


def _config_entry(core, name, bot):
    get = getattr(getattr(core, 'configCache', None), 'get', None)
    return get(name, bot) if callable(get) else None


def _check_expected(current, expected):
    # 旧调用方不传原值；新页面即使遇到已发布到内存的外部修改，也不能覆盖它。
    if expected is not None and current != expected:
        raise InvalidInput('配置已被其他窗口修改，请刷新后重试')


def _revision(values):
    # 分页管理页只对可编辑的覆盖层计算版本，无需把整份内容发回浏览器。
    raw = json.dumps(values, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    return hashlib.sha256(raw).hexdigest()[:20]


def _bots(proc):
    return proc.Proc_data.get('bot_info_dict', {})


def _check_account(proc, bot_hash, allow_unity=True):
    if not isinstance(bot_hash, str) or (bot_hash != 'unity' and bot_hash not in _bots(proc)) or (bot_hash == 'unity' and not allow_unity):
        raise InvalidInput('账号不存在')


def _offline_master_hashes(proc):
    if not _master_installed(proc):
        return set()
    try:
        current = _core().console.getAllAccountRelations()
    except Exception:
        return set()
    bots = _bots(proc)
    return {master for master, slaves in current.items()
            if isinstance(master, str) and master not in bots and isinstance(slaves, list) and slaves}


def _check_help_account(proc, bot_hash):
    if isinstance(bot_hash, str) and bot_hash != 'unity' and bot_hash in _offline_master_hashes(proc):
        return
    _check_account(proc, bot_hash, False)


def _ensure_help_loaded(core, bot_hash):
    data = getattr(core, 'helpDocData', None)
    if data is None:
        return
    values = data.dictHelpDoc.get(bot_hash)
    custom = data.dictHelpDocDefault.get(bot_hash)
    if isinstance(values, dict) and isinstance(custom, dict):
        return
    refresh = getattr(getattr(core, 'helpDoc', None), 'refreshHelp', None)
    if callable(refresh):
        with _io_lock():
            # 仅装入此前未加载的离线主账号，不能提前消费全局扩展变更。
            try:
                refresh((bot_hash,), (), force=True, replace=True)
            except ValueError as exc:
                raise InvalidInput(str(exc)) from exc
        return
    template = getattr(data, 'dictHelpDocTemp', None)
    loaded_values = dict(template) if isinstance(template, dict) else {}
    loaded_custom = {}
    try:
        path = Path(core.data.dataDirRoot) / bot_hash / 'console' / 'helpdocDefault.json'
        raw = json.loads(path.read_text(encoding='utf-8'))
        if isinstance(raw, dict):
            loaded_custom = {key: value for key, value in raw.items()
                             if isinstance(key, str) and isinstance(value, str)}
            loaded_values.update(loaded_custom)
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    if not isinstance(values, dict):
        data.dictHelpDoc[bot_hash] = loaded_values
    if not isinstance(custom, dict):
        data.dictHelpDocDefault[bot_hash] = loaded_custom


def _save_switch(console, bot, values, key, value):
    commit = getattr(console, 'commitConsoleSwitch', None)
    if callable(commit):
        commit(bot, key, value, expected=values)
    else:
        old = values[key]
        values[key] = value
        try:
            console.saveConsoleSwitch()
        except Exception:
            values[key] = old
            raise
    return value


def _content_hash(core, bot_hash):
    user_config = getattr(core, 'userConfig', None)
    if user_config is None:
        return bot_hash
    redirected = user_config.getRedirectedBotHash(bot_hash)
    return redirected if isinstance(redirected, str) else bot_hash


def online_status():
    """Return the OlivaDice global online count with a 2-hour cache (non-fatal on error)."""
    gui = sys.modules.get('OlivaDiceNativeGUI')
    gui_count = getattr(getattr(gui, 'load', None), 'onlineAPICount', None)
    if isinstance(gui_count, (int, str)):
        text = str(gui_count).strip()
        if text.isdigit():
            return {'online': text}

    now = time.monotonic()
    with _ONLINE_STATUS_LOCK:
        if now < _ONLINE_STATUS_CACHE['expires']:
            return {'online': _ONLINE_STATUS_CACHE['value']}

    value = None
    try:
        import requests
        core = _core()
        headers = {'User-Agent': getattr(getattr(core, 'data', None), 'bot_version_short_header', 'OlivaDiceWebUI')}
        web_tool = getattr(core, 'webTool', None)
        proxies = web_tool.get_system_proxy() if web_tool and hasattr(web_tool, 'get_system_proxy') else None
        response = requests.get(ONLINE_STATUS_URL, headers=headers, proxies=proxies, timeout=5)
        payload = response.json()
        if isinstance(payload, dict) and payload.get('status') == 200 and payload.get('code') == 0:
            day = payload.get('data', {}).get('online', {}).get('day')
            if day is not None:
                text = str(day).strip()
                if text:
                    value = text
    except Exception:
        value = None

    with _ONLINE_STATUS_LOCK:
        _ONLINE_STATUS_CACHE['value'] = value
        _ONLINE_STATUS_CACHE['expires'] = time.monotonic() + (
            ONLINE_STATUS_TTL if value is not None else ONLINE_STATUS_ERROR_TTL
        )
    return {'online': value}


def accounts(proc):
    with LOCK:
        result = [{'hash': 'unity', 'label': '全局设置', 'platform': 'global', 'model': '', 'id': 'unity'}]
        for bot_hash, info in _bots(proc).items():
            platform = getattr(info, 'platform', {}) or {}
            name = str(platform.get('platform', '未知平台'))
            model = str(platform.get('model', ''))
            bot_id = str(getattr(info, 'id', bot_hash))
            result.append({'hash': bot_hash, 'label': '{} ({})'.format(name, bot_id),
                           'platform': name, 'model': model, 'id': bot_id})
        return result


def _switch_summary(console, target_hash):
    switch_values = (
        getattr(console, 'dictConsoleSwitch', {}).get(target_hash, {})
        if console is not None else {}
    )
    if not isinstance(switch_values, dict):
        switch_values = {}
    count = sum(1 for value in switch_values.values() if type(value) is int)
    global_enable = switch_values.get('globalEnable')
    enabled = type(global_enable) is int and global_enable == 1
    return count, enabled


def _censor_count(core, target_hash):
    censor_mod = getattr(core, 'censorAPI', None)
    if censor_mod is None or not hasattr(censor_mod, 'getConfigList'):
        return False, 0
    try:
        items = censor_mod.getConfigList(target_hash)
    except Exception:
        return False, 0
    return True, len(items) if isinstance(items, list) else 0


def _chance_rule_count(proc, target_hash):
    try:
        loaded = 'ChanceCustom' in proc.get_plugin_list()
    except Exception:
        loaded = False
    if not loaded:
        return False, 0
    try:
        module = importlib.import_module('ChanceCustom')
    except (ImportError, AttributeError):
        return False, 0
    custom = getattr(getattr(module, 'load', None), 'dictCustomData', None)
    if not isinstance(custom, dict):
        return False, 0
    version = custom.get('dataVersion')
    if isinstance(version, bool) or version != 2:
        return False, 0
    data = custom.get('data')
    if not isinstance(data, dict):
        return False, 0
    rules = data.get(target_hash, {})
    return True, len(rules) if isinstance(rules, dict) else 0


def dashboard_summary(proc, bot_hash):
    """Return lightweight dashboard counters directly from memory."""
    _check_account(proc, bot_hash)
    with LOCK:
        core = _core()
        console = getattr(core, 'console', None)

        global_settings, global_enabled = _switch_summary(console, 'unity')
        global_censor_ok, global_censors = _censor_count(core, 'unity')
        global_chance_ok, global_chance_rules = _chance_rule_count(proc, 'unity')
        backup_available = _master_installed(proc)
        backup_values = (
            getattr(console, 'dictBackupConfig', {}).get('unity', {})
            if console is not None else {}
        )
        if not isinstance(backup_values, dict):
            backup_values = {}
        is_backup = backup_values.get('isBackup')
        # OlivaDiceMaster uses inverted semantics: 0 = enabled, 1 = disabled (default 0).
        backup_enabled = backup_available and (
            (type(is_backup) is int and is_backup == 0)
            or (is_backup is None and bool(backup_values))
        )
        pass_day = backup_values.get('passDay')
        backup_pass_day = pass_day if type(pass_day) is int else None
        global_summary = {
            'settings': global_settings,
            'enabled': global_enabled,
            'censorAvailable': global_censor_ok,
            'censors': global_censors,
            'chanceAvailable': global_chance_ok,
            'chanceRules': global_chance_rules,
            'backupAvailable': backup_available,
            'backupEnabled': backup_enabled,
            'backupPassDay': backup_pass_day,
        }

        if bot_hash == 'unity':
            return {
                'settings': 0,
                'enabled': False,
                'replies': 0,
                'docs': 0,
                'decks': 0,
                'censorAvailable': global_censor_ok,
                'censors': 0,
                'chanceAvailable': global_chance_ok,
                'chanceRules': 0,
                'global': global_summary,
            }

        settings_count, enabled = _switch_summary(console, bot_hash)
        censor_ok, censors_count = _censor_count(core, bot_hash)
        chance_ok, chance_rules = _chance_rule_count(proc, bot_hash)

        msg_custom = getattr(core, 'msgCustom', None)
        reply_values = (
            getattr(msg_custom, 'dictStrCustomDict', {}).get(bot_hash, {})
            if msg_custom is not None else {}
        )
        replies_count = (
            sum(1 for key, value in reply_values.items()
                if isinstance(key, str) and isinstance(value, str))
            if isinstance(reply_values, dict) else 0
        )

        help_data = getattr(core, 'helpDocData', None)
        if help_data is None:
            docs_count = 0
        else:
            _ensure_help_loaded(core, bot_hash)
            help_values = getattr(help_data, 'dictHelpDoc', {}).get(bot_hash, {})
            docs_count = (
                sum(1 for key, value in help_values.items()
                    if isinstance(key, str) and isinstance(value, str))
                if isinstance(help_values, dict) else 0
            )

        decks_count = deck_group_count(proc, bot_hash)
        return {
            'settings': settings_count,
            'enabled': enabled,
            'replies': replies_count,
            'docs': docs_count,
            'decks': decks_count,
            'censorAvailable': censor_ok,
            'censors': censors_count,
            'chanceAvailable': chance_ok,
            'chanceRules': chance_rules,
            'global': global_summary,
        }


def switches(proc, bot_hash):
    _check_account(proc, bot_hash)
    with LOCK:
        console = _core().console
        values = console.dictConsoleSwitch.get(bot_hash, {})
        template = console.dictConsoleSwitchTemplate.get('default', {})
        result = [{'key': key, 'section': section, 'label': label, 'value': values[key],
                 'min': minimum, 'max': maximum, 'description': description or SWITCH_NOTES.get(key, '')}
                for key, (section, label, minimum, maximum, description) in SWITCHES.items()
                if key in values and type(values[key]) is int]
        result.extend({'key': key, 'section': '插件配置', 'label': key, 'value': value,
                       'min': -2147483648, 'max': 2147483647,
                       'description': SWITCH_NOTES.get(key, '运行中的扩展配置项'), 'custom': key not in template}
                      for key, value in values.items() if key not in SWITCHES and type(value) is int)
        return result


def set_switch(proc, bot_hash, key, value, expected=None):
    _check_account(proc, bot_hash)
    if type(value) is not int:
        raise InvalidInput('设置值必须是整数')
    with LOCK, _io_lock():
        console = _core().console
        values = console.dictConsoleSwitch.get(bot_hash, {})
        if key not in values or type(values[key]) is not int:
            raise InvalidInput('此账号缺少设置项')
        minimum, maximum = (SWITCHES[key][2:4] if key in SWITCHES else (-2147483648, 2147483647))
        if not minimum <= value <= maximum:
            raise InvalidInput('设置值超出允许范围')
        _check_expected(values[key], expected)
        return _save_switch(console, bot_hash, values, key, value)


def replies(proc, bot_hash, reply_registry=None):
    _check_account(proc, bot_hash, False)
    with LOCK:
        core = _core()
        values = core.msgCustom.dictStrCustomDict.get(bot_hash, {})
        from . import gui_parity
        defaults = gui_parity._reply_defaults(proc, bot_hash)
        registry = reply_registry if reply_registry is not None else reply_fields.REGISTRY
        available = proc.get_plugin_list() if hasattr(proc, 'get_plugin_list') else ['OlivaDiceCore']
        declarations = registry.snapshot(available)
        result = []
        for key, value in values.items():
            if not isinstance(key, str) or not isinstance(value, str):
                continue
            default = defaults.get(key)
            if isinstance(default, str):
                # Compare against the default text instead of the overwrite ledger:
                # the ledger keeps stale entries (values restored to default, plugin-side
                # edits) and misses drift when a release changes the default text.
                modified = value != default
            else:
                modified = True
            declaration = declarations.get(key)
            metadata = declaration['metadata'] if declaration else reply_fields.undeclared_metadata()
            note = declaration['note'] if declaration and declaration['note'] else REPLY_NOTES.get(key, '')
            result.append({'key': key, 'value': value, 'note': note, 'field_metadata': metadata,
                           'modified': modified, 'default': default if isinstance(default, str) else None})
        return result


def _reply_entry(key, value, defaults, registry, available):
    default = defaults.get(key)
    if isinstance(default, str):
        modified = value != default
    else:
        modified = True
    declaration = registry.get(key, available)
    metadata = declaration['metadata'] if declaration else reply_fields.undeclared_metadata()
    note = declaration['note'] if declaration and declaration['note'] else REPLY_NOTES.get(key, '')
    return {
        'key': key, 'value': value, 'note': note, 'field_metadata': metadata,
        'modified': modified, 'default': default if isinstance(default, str) else None,
    }


def _paginate(items, page=1, page_size=100, default_size=100):
    try:
        size = max(1, min(500, int(page_size)))
    except (TypeError, ValueError):
        size = default_size
    try:
        req_page = max(1, int(page))
    except (TypeError, ValueError):
        req_page = 1
    page_count = max(1, math.ceil(len(items) / size))
    current_page = min(req_page, page_count)
    start = (current_page - 1) * size
    return items[start:start + size], current_page, page_count, size


def reply_list(proc, bot_hash, query='', status='all', page=1, page_size=100,
               selected='', locate_selected=False, reply_registry=None):
    _check_account(proc, bot_hash, False)
    status = status if status in ('all', 'modified', 'unmodified') else 'all'
    q = query.lower() if isinstance(query, str) else ''
    with LOCK:
        core = _core()
        with _io_lock():
            values = core.msgCustom.dictStrCustomDict.get(bot_hash, {})
            updates = core.msgCustom.dictStrCustomUpdateDict.get(bot_hash, {})
        from . import gui_parity
        defaults = gui_parity._reply_defaults(proc, bot_hash)
        registry = reply_registry if reply_registry is not None else reply_fields.REGISTRY
        available = proc.get_plugin_list() if hasattr(proc, 'get_plugin_list') else ['OlivaDiceCore']
        notes = registry.note_map(available)
        total = 0
        matched = []
        for key, value in values.items():
            if not isinstance(key, str) or not isinstance(value, str):
                continue
            total += 1
            default = defaults.get(key)
            builtin = isinstance(default, str)
            modified = (value != default) if builtin else True
            if status == 'modified' and not modified:
                continue
            if status == 'unmodified' and modified:
                continue
            note = notes.get(key) or REPLY_NOTES.get(key, '')
            if q and q not in key.lower() and q not in note.lower() and q not in value.lower():
                continue
            matched.append((key, note, value, modified, builtin))
        try:
            size = max(1, min(500, int(page_size)))
        except (TypeError, ValueError):
            size = 100
        req_page = page
        if locate_selected and isinstance(selected, str) and selected:
            for index, entry in enumerate(matched):
                if entry[0] == selected:
                    req_page = index // size + 1
                    break
        page_entries, current_page, page_count, _ = _paginate(matched, req_page, size)
        items = [
            {
                'key': key,
                'preview': (note or value)[:120],
                'modified': modified,
                'builtin': builtin,
            }
            for key, note, value, modified, builtin in page_entries
        ]
        selected_key = ''
        if isinstance(selected, str) and selected and isinstance(values.get(selected), str):
            selected_key = selected
        elif page_entries:
            selected_key = page_entries[0][0]
        selected_item = (
            _reply_entry(selected_key, values[selected_key], defaults, registry, available)
            if selected_key else None
        )
        return {
            'total': total,
            'revision': _revision(updates),
            'filtered': len(matched),
            'page': current_page,
            'pageCount': page_count,
            'items': items,
            'selectedItem': selected_item,
            'reply_tools': reply_fields.reply_tools(),
        }


def reply_item(proc, bot_hash, key, reply_registry=None):
    _check_account(proc, bot_hash, False)
    if not isinstance(key, str) or not key:
        raise InvalidInput('回复键不存在')
    with LOCK:
        core = _core()
        values = core.msgCustom.dictStrCustomDict.get(bot_hash, {})
        value = values.get(key)
        if not isinstance(value, str):
            raise InvalidInput('回复键不存在')
        from . import gui_parity
        defaults = gui_parity._reply_defaults(proc, bot_hash)
        registry = reply_registry if reply_registry is not None else reply_fields.REGISTRY
        available = proc.get_plugin_list() if hasattr(proc, 'get_plugin_list') else ['OlivaDiceCore']
        return _reply_entry(key, value, defaults, registry, available)


def reply_update(proc, bot_hash, data):
    with LOCK, _io_lock():
        revision = data.get('revision')
        value = set_reply(proc, bot_hash, data.get('key'), data.get('value'), data.get('action') == 'reset',
                          expected=data.get('expected'), revision=revision)
        result = {'value': value}
        # 不能为只校验单个键的旧请求签发包含其他窗口改动的列表版本。
        if revision is not None:
            result['revision'] = _revision(_core().msgCustom.dictStrCustomUpdateDict.get(bot_hash, {}))
        return result


def set_reply(proc, bot_hash, key, value=None, reset=False, expected=None, revision=None):
    _check_account(proc, bot_hash, False)
    if not isinstance(key, str) or (not reset and not isinstance(value, str)):
        raise InvalidInput('回复键和值必须是文本')
    if not reset and len(value) > 20000:
        raise InvalidInput('回复内容过长')
    with LOCK, _io_lock():
        core = _core()
        current = core.msgCustom.dictStrCustomDict.get(bot_hash, {})
        if key not in current or not isinstance(current[key], str):
            raise InvalidInput('回复键不存在')
        _check_expected(current[key], expected)
        updates = core.msgCustom.dictStrCustomUpdateDict.get(bot_hash, {})
        if revision is not None:
            _check_expected(_revision(updates), revision)
        from . import gui_parity
        default = gui_parity._reply_defaults(proc, bot_hash).get(key)
        if reset:
            if not isinstance(default, str):
                raise InvalidInput('此回复没有可恢复的默认值')
            value = default
        commit = getattr(core.msgCustomManager, 'commitMsgCustomByBotHash', None)
        changes = updates.copy()
        if value == default:
            changes.pop(key, None)
        else:
            changes[key] = value
        if callable(commit):
            commit(bot_hash, changes)
        else:
            # 老 Core 的单条保存需保留调用方已持有的有效词典引用。
            original = current[key]
            current[key] = value
            try:
                gui_parity._save_legacy_replies(core, bot_hash, current, changes)
            except Exception:
                current[key] = original
                raise
        return core.msgCustom.dictStrCustomDict[bot_hash][key]


def masters(proc, bot_hash):
    _check_account(proc, bot_hash, False)
    with LOCK:
        values = _core().console.dictConsoleSwitch.get(bot_hash, {})
        return [{'id': str(pair[0]), 'platform': str(pair[1])} for pair in values.get('masterList', [])
                if isinstance(pair, (list, tuple)) and len(pair) == 2]


def change_master(proc, bot_hash, action, master_id, expected=None):
    _check_account(proc, bot_hash, False)
    if (action not in ('add', 'remove') or not isinstance(master_id, str)
            or not re.fullmatch(r'[A-Za-z0-9]{1,32}', master_id)):
        raise InvalidInput('请输入有效的骰主 ID（1 至 32 位字母或数字）')
    with LOCK, _io_lock():
        console = _core().console
        values = console.dictConsoleSwitch.get(bot_hash, {})
        if not isinstance(values.get('masterList'), list):
            raise InvalidInput('此账号没有骰主列表')
        if expected is not None:
            _check_expected(masters(proc, bot_hash), expected)
        existing = [pair for pair in values['masterList']
                    if not isinstance(pair, (list, tuple)) or not pair or str(pair[0]) != master_id]
        if action == 'add':
            info = _bots(proc)[bot_hash]
            platform = str((getattr(info, 'platform', {}) or {}).get('platform', ''))
            existing.append([master_id, platform])
        _save_switch(console, bot_hash, values, 'masterList', existing)
        return masters(proc, bot_hash)


def relations(proc):
    with LOCK:
        if not _master_installed(proc):
            return {'available': False, 'accountHashes': [], 'relations': []}
        console = _core().console
        current = console.getAllAccountRelations()
        bots = _bots(proc)
        known = set(bots) | set(console.dictConsoleSwitch)
        known.update(master for master in current if isinstance(master, str))
        known.update(slave for slaves in current.values() if isinstance(slaves, list)
                     for slave in slaves if isinstance(slave, str))
        return {'available': True, 'accountHashes': sorted(known - {'unity'}), 'relations': [
            {'master': master, 'slave': slave,
             'masterOnline': master in bots, 'slaveOnline': slave in bots}
            for master, slaves in current.items() if isinstance(slaves, list)
            for slave in slaves
            if isinstance(master, str) and isinstance(slave, str)
        ]}


def change_relation(proc, action, slave, master=None):
    if action not in ('link', 'unlink'):
        raise InvalidInput('账号关系操作无效')
    if not _master_installed(proc):
        raise InvalidInput('需要 OlivaDiceMaster 才能管理账号关系')
    with LOCK, _io_lock():
        if action == 'link':
            known = set(relations(proc)['accountHashes'])
            if (not isinstance(slave, str) or not isinstance(master, str)
                    or slave not in known or master not in known):
                raise InvalidInput('主账号或从账号不在已保存的账号列表中')
            if master == slave:
                raise InvalidInput('主从账号不能相同')
        if action == 'unlink':
            if not isinstance(slave, str) or not slave or not any(
                    isinstance(slaves, list) and slave in slaves and (master is None or master == current_master)
                    for current_master, slaves in _core().console.getAllAccountRelations().items()):
                raise InvalidInput('账号关系不存在，请刷新后重试')
        import OlivaDiceMaster
        if action == 'link':
            ok, message = OlivaDiceMaster.accountManager.linkAccount(slave, master, None)
        else:
            ok, message = OlivaDiceMaster.accountManager.unlinkAccount(slave, None, None)
        if not ok:
            raise InvalidInput(message)
        return relations(proc)


def _help_store(core, bot_hash):
    data = getattr(core, 'helpDocData', None)
    help_mod = getattr(core, 'helpDoc', None)
    if data is None or help_mod is None:
        raise InvalidInput('帮助文档未加载')
    _ensure_help_loaded(core, bot_hash)
    values = data.dictHelpDoc.setdefault(bot_hash, {})
    custom = data.dictHelpDocDefault.setdefault(bot_hash, {})
    if not isinstance(values, dict) or not isinstance(custom, dict):
        raise InvalidInput('帮助文档数据无效')
    return values, custom


def _save_help_docs(core, bot_hash, updates):
    # 管理页编辑选中的账号，不走消息命令的主从重定向。
    commit = getattr(core.helpDoc, 'commitHelpDocByBotHash', None)
    if callable(commit):
        return commit(bot_hash, updates)
    data = core.helpDocData
    previous = data.dictHelpDocDefault[bot_hash]
    data.dictHelpDocDefault[bot_hash] = updates
    try:
        save = getattr(core.helpDoc, 'saveHelpDocByBotHash', None)
        if callable(save):
            save(bot_hash)
    except Exception:
        data.dictHelpDocDefault[bot_hash] = previous
        raise
    values = data.dictHelpDoc[bot_hash]
    for key in previous.keys() - updates.keys():
        values.pop(key, None)
    values.update((key, value) for key, value in updates.items() if previous.get(key) != value)
    return updates.copy()


def _read_help_dir(directory):
    path = Path(directory)
    cache_key = str(path)
    if not path.is_dir():
        _HELP_DIR_CACHE.pop(cache_key, None)
        return {}
    entries = []
    try:
        with os.scandir(path) as iterator:
            for entry in iterator:
                try:
                    if not entry.is_file():
                        continue
                    stat = entry.stat()
                    entries.append((
                        entry.name, stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size, stat.st_ino,
                    ))
                except OSError:
                    continue
    except OSError:
        return {}
    entries.sort()
    signature = tuple(entries)
    cached = _HELP_DIR_CACHE.get(cache_key)
    if cached is not None and cached[0] == signature:
        return cached[1]
    parsed = {}
    for name, *_ in entries:
        try:
            payload = json.loads((path / name).read_text(encoding='utf-8'))
        except (OSError, ValueError):
            continue
        values = payload.get('helpdoc') if isinstance(payload, dict) else None
        if not isinstance(values, dict):
            continue
        for key, value in values.items():
            if isinstance(key, str) and isinstance(value, str):
                parsed[key] = value
    _HELP_DIR_CACHE[cache_key] = (signature, parsed)
    return parsed


def _merge_help_files(defaults, directory):
    defaults.update(_read_help_dir(directory))


def _help_defaults(core, bot_hash):
    defaults = getattr(getattr(core, 'helpDoc', None), 'getHelpDocDefaults', None)
    if callable(defaults):
        return defaults(bot_hash)
    data = getattr(core, 'helpDocData', None)
    template = getattr(data, 'dictHelpDocTemp', None) if data is not None else None
    defaults = {key: value for key, value in template.items()
                if isinstance(key, str) and isinstance(value, str)} if isinstance(template, dict) else {}
    root = Path(getattr(getattr(core, 'data', None), 'dataDirRoot', '') or '.')
    _merge_help_files(defaults, root / 'unity' / 'extend' / 'helpdoc')
    _merge_help_files(defaults, root / bot_hash / 'extend' / 'helpdoc')
    return defaults


def _deck_help(core, bot_hash):
    # 与 Core.rebuildHelp 使用同一来源，包含从账号的列表模式和主账号的牌堆索引。
    derive = getattr(getattr(core, 'drawCard', None), 'deckHelp', None)
    return derive(bot_hash, _content_hash(core, bot_hash)) if callable(derive) else {}


def _help_entry(key, value, custom, defaults, derived):
    default = derived.get(key, defaults.get(key))
    default = default if isinstance(default, str) else None
    return {
        'key': key, 'value': value, 'custom': key in custom,
        'readOnly': key in derived,
        'modified': default is None or value != default, 'default': default,
    }


def help_docs(proc, bot_hash):
    _check_help_account(proc, bot_hash)
    with LOCK:
        core = _core()
        data = getattr(core, 'helpDocData', None)
        if data is None:
            return []
        with _io_lock():
            _ensure_help_loaded(core, bot_hash)
            values = data.dictHelpDoc.get(bot_hash, {})
            custom = data.dictHelpDocDefault.get(bot_hash, {})
            derived = _deck_help(core, bot_hash)
        if not isinstance(values, dict):
            return []
        if not isinstance(custom, dict):
            custom = {}
        defaults = _help_defaults(core, bot_hash)
        result = []
        for key, value in values.items():
            if not isinstance(key, str) or not isinstance(value, str):
                continue
            result.append(_help_entry(key, value, custom, defaults, derived))
        return result


def help_doc_list(proc, bot_hash, query='', status='all', page=1, page_size=100,
                  selected='', locate_selected=False, limit=None):
    _check_help_account(proc, bot_hash)
    status = status if status in ('all', 'modified', 'unmodified', 'custom') else 'all'
    q = query.lower() if isinstance(query, str) else ''
    effective_size = limit if limit is not None else page_size
    with LOCK:
        core = _core()
        data = getattr(core, 'helpDocData', None)
        if data is None:
            return {'total': 0, 'shown': 0, 'page': 1, 'pageCount': 1,
                    'truncated': False, 'items': [], 'selectedItem': None}
        with _io_lock():
            _ensure_help_loaded(core, bot_hash)
            values = data.dictHelpDoc.get(bot_hash, {})
            custom = data.dictHelpDocDefault.get(bot_hash, {})
            derived = _deck_help(core, bot_hash)
        if not isinstance(values, dict):
            return {'total': 0, 'shown': 0, 'page': 1, 'pageCount': 1,
                    'truncated': False, 'items': [], 'selectedItem': None}
        if not isinstance(custom, dict):
            custom = {}
        defaults = _help_defaults(core, bot_hash)
        total = 0
        matched = []
        for key, value in values.items():
            if not isinstance(key, str) or not isinstance(value, str):
                continue
            total += 1
            default = derived.get(key, defaults.get(key))
            builtin = isinstance(default, str)
            is_custom = key in custom
            modified = (not builtin) or value != default
            if status == 'custom' and not is_custom:
                continue
            if status == 'modified' and not modified:
                continue
            if status == 'unmodified' and modified:
                continue
            if q and q not in key.lower() and q not in value.lower():
                continue
            matched.append({
                'key': key, 'custom': is_custom, 'modified': modified, 'builtin': builtin,
            })
        try:
            size = max(1, min(500, int(effective_size)))
        except (TypeError, ValueError):
            size = 100
        req_page = page
        if locate_selected and isinstance(selected, str) and selected:
            for index, entry in enumerate(matched):
                if entry['key'] == selected:
                    req_page = index // size + 1
                    break
        items, current_page, page_count, _ = _paginate(matched, req_page, size)
        selected_key = ''
        if isinstance(selected, str) and selected and isinstance(values.get(selected), str):
            selected_key = selected
        elif items:
            selected_key = items[0]['key']
        selected_item = (
            _help_entry(selected_key, values[selected_key], custom, defaults, derived)
            if selected_key else None
        )
        return {
            'total': total,
            'revision': _revision(custom),
            'shown': len(matched),
            'page': current_page,
            'pageCount': page_count,
            'truncated': len(matched) > len(items),
            'items': items,
            'selectedItem': selected_item,
        }


def help_doc_item(proc, bot_hash, key):
    _check_help_account(proc, bot_hash)
    if not isinstance(key, str) or not key:
        raise InvalidInput('帮助词条不存在')
    with LOCK:
        core = _core()
        data = getattr(core, 'helpDocData', None)
        if data is None:
            raise InvalidInput('帮助文档未加载')
        with _io_lock():
            _ensure_help_loaded(core, bot_hash)
            values = data.dictHelpDoc.get(bot_hash, {})
            custom = data.dictHelpDocDefault.get(bot_hash, {})
            derived = _deck_help(core, bot_hash)
        if not isinstance(values, dict) or not isinstance(values.get(key), str):
            raise InvalidInput('帮助词条不存在')
        if not isinstance(custom, dict):
            custom = {}
        defaults = _help_defaults(core, bot_hash)
        return _help_entry(key, values[key], custom, defaults, derived)


def export_help_docs(proc, bot_hash):
    with LOCK, _io_lock():
        _check_help_account(proc, bot_hash)
        # 导出实际覆盖层，而不是遮住它的派生文本。
        _, custom = _help_store(_core(), bot_hash)
        return custom.copy()


def _help_import_payload(data):
    if not isinstance(data, dict):
        raise InvalidInput('帮助文档必须是 JSON 对象')
    incoming = data['helpdoc'] if isinstance(data.get('helpdoc'), dict) else data
    if len(incoming) > 5000:
        raise InvalidInput('帮助文档条目过多')
    for key, value in incoming.items():
        if (not isinstance(key, str) or not key.strip() or len(key) > 100
                or not isinstance(value, str) or len(value) > 20000):
            raise InvalidInput('帮助词条格式无效')
    return incoming


def import_help_docs(proc, bot_hash, data, revision=None):
    incoming = _help_import_payload(data)
    with LOCK, _io_lock():
        _check_help_account(proc, bot_hash)
        core = _core()
        _, custom = _help_store(core, bot_hash)
        if revision is not None:
            _check_expected(_revision(custom), revision)
        derived = _deck_help(core, bot_hash)
        updates = custom.copy()
        for key, value in incoming.items():
            name = key.strip()
            if name in derived:
                raise InvalidInput('此帮助词条由牌堆自动生成，不能直接修改')
            updates[name] = value
        return _save_help_docs(core, bot_hash, updates)


def set_help_doc(proc, bot_hash, key, value=None, delete=False, create=False, expected=None):
    if not isinstance(key, str) or not key.strip() or len(key) > 100 or (not delete and (not isinstance(value, str) or len(value) > 20000)):
        raise InvalidInput('帮助词条格式无效')
    with LOCK, _io_lock():
        _check_help_account(proc, bot_hash)
        core = _core()
        values, custom = _help_store(core, bot_hash)
        name = key.strip()
        if name in _deck_help(core, bot_hash):
            raise InvalidInput('此帮助词条由牌堆自动生成，不能直接修改')
        _check_expected(values.get(name), expected)
        if delete:
            if name not in custom:
                raise InvalidInput('只能删除自定义词条')
            updates = custom.copy()
            del updates[name]
        else:
            if create and name in values:
                raise InvalidInput('词条已存在，请在列表中编辑')
            updates = {**custom, name: value}
        _save_help_docs(core, bot_hash, updates)
        return None if delete else value


def _deck_aliases(name):
    """Return the names Core may derive from a deck filename.

    Older Core releases use ``rstrip`` for extensions, so keep the historical
    spelling in addition to the normal stem when matching a loaded index.
    """
    value = Path(name).name
    lowered = value.lower()
    aliases = {value, Path(value).stem}
    for extension in ('.json5', '.json', '.yaml', '.yml', '.xlsx', '.xls'):
        if lowered.endswith(extension):
            aliases.add(value.rstrip(extension))
    return {item.casefold() for item in aliases if item}


def _matching_deck(index, filename):
    aliases = _deck_aliases(filename)
    for name, groups in index.items():
        if isinstance(name, str) and isinstance(groups, list) and name.casefold() in aliases:
            return name, groups
    return None


def _global_deck_index(proc, data):
    """Read global deck entries, including compatibility with older Core builds."""
    indexes = getattr(data, 'dictDeckIndex', {})
    direct = indexes.get('unity', {})
    result = dict(direct) if isinstance(direct, dict) else {}
    root = Path(_core().data.dataDirRoot) / 'unity' / 'extend'
    for folder, extensions in (('deckclassic', {'.json', '.json5'}),
                               ('deckyaml', {'', '.yaml', '.yml'}),
                               ('deckexcel', {'.xlsx', '.xls'})):
        location = root / folder
        if not location.is_dir():
            continue
        for path in location.iterdir():
            if not path.is_file() or path.suffix.lower() not in extensions:
                continue
            for bot_hash in _bots(proc):
                index = indexes.get(_content_hash(_core(), bot_hash), {})
                if not isinstance(index, dict):
                    continue
                match = _matching_deck(index, path.name)
                if match:
                    result.setdefault(match[0], match[1])
                    break
    return result


def decks(proc, bot_hash):
    _check_account(proc, bot_hash)
    with LOCK:
        core = _core()
        data = getattr(core, 'drawCardData', None)
        if data is None:
            return []
        content_hash = _content_hash(core, bot_hash)
        loaded = getattr(data, 'dictDeck', {}).get(content_hash, {})
        builtins = getattr(data, 'dictDeckTemp', {})
        builtin_groups = [name for name in builtins
                          if isinstance(name, str) and isinstance(loaded.get(name), list)]
        result = ([{'name': '内置牌堆', 'groups': builtin_groups, 'count': len(builtin_groups)}]
                  if builtin_groups else [])
        index = (_global_deck_index(proc, data) if bot_hash == 'unity'
                 else getattr(data, 'dictDeckIndex', {}).get(content_hash, {}))
        result.extend({'name': name, 'groups': groups, 'count': len(groups)}
                      for name, groups in index.items() if isinstance(name, str) and isinstance(groups, list))
        return result


def deck_group_count(proc, bot_hash):
    _check_account(proc, bot_hash)
    with LOCK:
        core = _core()
        data = getattr(core, 'drawCardData', None)
        if data is None:
            return 0
        if bot_hash == 'unity':
            return len({group for deck in decks(proc, bot_hash) for group in deck['groups']})
        loaded = getattr(data, 'dictDeck', {}).get(_content_hash(core, bot_hash), {})
        return sum(isinstance(name, str) and isinstance(cards, list)
                   for name, cards in loaded.items())


def reload_decks(proc):
    with LOCK:
        core = _core()
        if not hasattr(core, 'drawCard'):
            raise InvalidInput('牌堆模块未加载')
        core.drawCard.reloadDeck()
        return True


def _master_installed(proc):
    try:
        return 'OlivaDiceMaster' in proc.get_plugin_list()
    except (AttributeError, TypeError):
        return importlib.util.find_spec('OlivaDiceMaster') is not None


def _censor_mod():
    core = _core()
    module = getattr(core, 'censorAPI', None)
    if module is None:
        raise InvalidInput('敏感词模块未加载')
    return module


def censors(proc, bot_hash):
    _check_account(proc, bot_hash)
    with LOCK:
        module = _censor_mod()
        data = module.getCensorSnapshot(bot_hash)
        words = data['config']
        from_files = data['fromFiles']
        return {
            'scope': bot_hash,
            'words': words,
            'count': len(words),
            'fromFileCount': len(from_files),
            'fromFileSample': from_files[:20],
            'files': data.get('files') if isinstance(data.get('files'), list) else [],
            'inheritedCount': len(set(module.getConfigList('unity')) - set(words)) if bot_hash != 'unity' else 0,
        }


def censor_list(proc, bot_hash, query='', page=1, page_size=100):
    _check_account(proc, bot_hash)
    q = query.lower() if isinstance(query, str) else ''
    with LOCK:
        module = _censor_mod()
        data = module.getCensorSnapshot(bot_hash)
        words = data['config']
        from_files = data['fromFiles']
        raw_files = data.get('files') if isinstance(data.get('files'), list) else []
        file_summaries = [
            {'name': item['name'], 'count': int(item.get('count', len(item.get('lines') or [])))}
            for item in raw_files
            if isinstance(item, dict) and item.get('name')
        ]
        matched = [word for word in words if q in word.lower()] if q else words
        page_words, current_page, page_count, _ = _paginate(matched, page, page_size)
        return {
            'scope': bot_hash,
            'count': len(words),
            'filtered': len(matched),
            'page': current_page,
            'pageCount': page_count,
            'revision': _revision(words),
            'words': list(page_words),
            'fromFileCount': len(from_files),
            'inheritedCount': len(set(module.getConfigList('unity')) - set(words)) if bot_hash != 'unity' else 0,
            'fileSummaries': file_summaries,
        }


def censor_file(proc, bot_hash, name='', query='', page=1, page_size=100, limit=None):
    _check_account(proc, bot_hash)
    q = query.lower() if isinstance(query, str) else ''
    effective_size = limit if limit is not None else page_size
    with LOCK:
        module = _censor_mod()
        data = module.getCensorSnapshot(bot_hash)
        raw_files = [
            item for item in (data.get('files') if isinstance(data.get('files'), list) else [])
            if isinstance(item, dict) and item.get('name')
        ]
        target = next((item for item in raw_files if item['name'] == name), None) if name else None
        if target is None and raw_files:
            target = raw_files[0]
        if target is None:
            return {'name': '', 'count': 0, 'matched': 0, 'page': 1, 'pageCount': 1,
                    'truncated': False, 'lines': []}
        lines = target.get('lines') if isinstance(target.get('lines'), list) else []
        matched = []
        for line in lines:
            text = line if isinstance(line, str) else str(line)
            if q and q not in text.lower():
                continue
            matched.append(text)
        page_lines, current_page, page_count, _ = _paginate(matched, page, effective_size)
        return {
            'name': target['name'],
            'count': int(target.get('count', len(lines))),
            'matched': len(matched),
            'page': current_page,
            'pageCount': page_count,
            'truncated': len(matched) > len(page_lines),
            'lines': list(page_lines),
        }


def set_censor(proc, bot_hash, action, word=None, words=None,
               compact=False, query='', page=1, page_size=100, revision=None):
    _check_account(proc, bot_hash)
    if action not in ('add', 'delete', 'replace', 'import', 'clear', 'reload'):
        raise InvalidInput('敏感词操作无效')
    with LOCK, _io_lock():
        module = _censor_mod()
        current = list(module.getConfigList(bot_hash))
        if action != 'reload' and revision is not None:
            _check_expected(_revision(current), revision)
        def _result(report=None):
            snapshot = (
                censor_list(proc, bot_hash, query=query, page=page, page_size=page_size)
                if compact else censors(proc, bot_hash)
            )
            if report is not None:
                snapshot['report'] = report
            return snapshot
        if action == 'reload':
            try:
                module.reloadConfigList(bot_hash)
                try:
                    if hasattr(module, 'reloadCensorFiles'):
                        module.reloadCensorFiles(bot_hash)
                finally:
                    # 文本库损坏时仍须让已重载的自定义词与匹配器保持一致。
                    module.rebuildCensorByHash(bot_hash)
            except ValueError as error:
                raise InvalidInput(str(error)) from error
            return _result()
        if action == 'clear':
            module.setConfigList(bot_hash, [])
            module.rebuildCensorByHash(bot_hash)
            return _result()
        if action == 'add':
            raw_lines = words if isinstance(words, list) else ([word] if word is not None else [])
            report = module.summarizeCensorAdds(current, raw_lines)
            if report['total'] == 0:
                raise InvalidInput('请输入要添加的敏感词，每行一条')
            if report['accepted']:
                module.setConfigList(bot_hash, list(current) + report['accepted'])
                module.rebuildCensorByHash(bot_hash)
            return _result({
                'total': report['total'],
                'success': report['success'],
                'failed': report['failed'],
                'failures': report['failures'],
            })
        if action == 'delete':
            incoming = module.normalizeCensorWordList([word] if word is not None else [])
            if not incoming:
                raise InvalidInput('请选择要删除的敏感词')
            target = incoming[0]
            if target not in current:
                raise InvalidInput('该敏感词不存在，请刷新后重试')
            current.remove(target)
            module.setConfigList(bot_hash, current)
            module.rebuildCensorByHash(bot_hash)
            return _result()
        if action == 'replace':
            # 修改词条:把旧词换成新词,位置保持不变。
            old = module.normalizeCensorWord(word)
            new = module.normalizeCensorWord((words or {}).get('value')) if isinstance(words, dict) else None
            if old is None or new is None:
                raise InvalidInput('请输入修改前后的敏感词')
            if old not in current:
                raise InvalidInput('该敏感词不存在，请刷新后重试')
            index = current.index(old)
            current[index] = new
            module.setConfigList(bot_hash, current)
            module.rebuildCensorByHash(bot_hash)
            return _result()
        incoming = module.normalizeCensorWordList(words or [])
        if not incoming:
            raise InvalidInput('导入内容没有有效的敏感词')
        module.setConfigList(bot_hash, incoming)
        module.rebuildCensorByHash(bot_hash)
        return _result()


def export_censors(proc, bot_hash):
    _check_account(proc, bot_hash)
    with LOCK:
        return list(_censor_mod().getConfigList(bot_hash))


def backup(proc):
    with LOCK:
        values = getattr(_core().console, 'dictBackupConfig', {}).get('unity', {})
        return {'available': _master_installed(proc), 'settings': {key: values.get(key) for key in
                ('isBackup', 'startDate', 'passDay', 'backupTime', 'maxBackupCount')}}


def set_backup(proc, settings, expected=None):
    if not _master_installed(proc):
        raise InvalidInput('需要安装 OlivaDiceMaster 才能启用备份')
    if not isinstance(settings, dict):
        raise InvalidInput('备份配置格式错误')
    required = ('isBackup', 'startDate', 'passDay', 'backupTime', 'maxBackupCount')
    if any(key not in settings for key in required) or any(key not in required for key in settings):
        raise InvalidInput('备份配置不完整')
    if type(settings['isBackup']) is not int or settings['isBackup'] not in (0, 1):
        raise InvalidInput('备份开关无效')
    if type(settings['passDay']) is not int or not 1 <= settings['passDay'] <= 365:
        raise InvalidInput('备份间隔须为 1–365 天')
    if type(settings['maxBackupCount']) is not int or not 1 <= settings['maxBackupCount'] <= 100:
        raise InvalidInput('保留数量须为 1–100')
    if not isinstance(settings['startDate'], str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', settings['startDate']):
        raise InvalidInput('开始日期格式应为 YYYY-MM-DD')
    try:
        datetime.date.fromisoformat(settings['startDate'])
    except ValueError:
        raise InvalidInput('开始日期无效') from None
    if not isinstance(settings['backupTime'], str) or not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d', settings['backupTime']):
        raise InvalidInput('备份时间格式应为 HH:MM:SS')
    with LOCK, _io_lock():
        core = _core()
        console = core.console
        values = console.dictBackupConfig.get('unity', {})
        if not values:
            raise InvalidInput('备份模块尚未初始化')
        if expected is not None:
            _check_expected({key: values.get(key) for key in required}, expected)
        entry = _config_entry(core, 'backup', 'unity')
        if entry is not None:
            entry.save({**values, **settings})
            return backup(proc)
        old = values.copy()
        values.update(settings)
        try:
            console.saveBackupConfig()
        except Exception:
            values.clear()
            values.update(old)
            raise
        return backup(proc)
