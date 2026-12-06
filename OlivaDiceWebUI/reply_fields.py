"""Static reply-field descriptions and optional, memory-only plugin declarations."""

import copy
import json
import logging
import threading
from pathlib import Path


REPLY_FIELD_API_VERSION = 1
DEFAULT_CAPABILITIES = ('core_format', 'message_output', 'message_split')
_CAPABILITIES = frozenset(DEFAULT_CAPABILITIES)
_OFFICIAL_OWNERS = frozenset((
    'OlivaDiceCore', 'OlivaDiceJoy', 'OlivaDiceMaster',
    'OlivaDiceLogger', 'OlivaDiceOdyssey', 'OlivaStoryCore',
))

REPLY_TOOLS = (
    {'id': 'newline', 'label': '换行', 'text': r'{\n}',
     'description': '在同一条消息内换行', 'requires': ['core_format']},
    {'id': 'tab', 'label': '制表符', 'text': r'{\t}',
     'description': '插入制表符', 'requires': ['core_format']},
    {'id': 'split', 'label': '分条发送', 'text': '{SPLIT}',
     'description': '将前后内容拆成多条发送',
     'requires': ['message_output', 'message_split']},
    {'id': 'random', 'label': '随机回复分隔', 'text': '|',
     'description': '分隔多条候选文案，随机发送一段',
     'requires': ['core_format']},
    {'id': 'literal_pipe', 'label': '普通竖线', 'text': '{OR}',
     'description': '输出普通竖线字符', 'requires': ['core_format']},
    {'id': 'image', 'label': '图片', 'text': '[CQ:image,file=图片名.png]',
     'description': '图片放在 OlivOS目录/data/images/ 下。可在其中新建子文件夹并用 / 分隔路径，如 data/images/表情/开心.png 写成 file=表情/开心.png。',
     'requires': ['message_output'], 'selection': {'start': 15, 'end': 22}},
)


def _error(owner, key, kind, conflict=False):
    # 只标出定位信息和错误类别，不把插件的完整声明或说明写入日志。
    owner_text = owner if isinstance(owner, str) else '<owner>'
    key_text = key if isinstance(key, str) else '<key>'
    message = '{} / {}: {}'.format(ascii(owner_text[:100]), ascii(key_text[:100]), kind)
    raise (ValueError if conflict else TypeError)(message)


def _text(value, owner, key, kind, allow_empty=False):
    if not isinstance(value, str) or (not allow_empty and not value.strip()):
        _error(owner, key, kind)
    return value


def _normalize(owner, replies, builtin=False):
    if not isinstance(replies, dict):
        _error(owner, '', 'replies 类型错误')
    result = {}
    for key, declaration in replies.items():
        _text(key, owner, '', '回复键类型错误')
        if not isinstance(declaration, dict):
            _error(owner, key, '声明类型错误')
        allowed = {'note', 'fields', 'capabilities', 'description'}
        if set(declaration) - allowed or 'fields' not in declaration:
            _error(owner, key, '声明结构错误')
        note = _text(declaration.get('note', ''), owner, key, 'note 类型错误', allow_empty=builtin)
        description = _text(declaration.get('description', note), owner, key,
                            'description 类型错误', allow_empty=True)
        fields = declaration['fields']
        if not isinstance(fields, dict):
            _error(owner, key, 'fields 类型错误')
        normalized_fields = []
        for name, field in fields.items():
            _text(name, owner, key, '字段名称类型错误')
            if any(char in '{}\r\n\t' or ord(char) < 32 for char in name):
                _error(owner, key, '字段名称格式错误')
            if not isinstance(field, dict) or set(field) != {'label', 'description'}:
                _error(owner, key, '字段结构错误')
            normalized_fields.append({
                'name': name,
                'label': _text(field['label'], owner, key, 'label 类型错误'),
                'description': _text(field['description'], owner, key, '字段说明类型错误'),
            })
        capabilities = declaration.get('capabilities', list(DEFAULT_CAPABILITIES))
        if not isinstance(capabilities, list) or any(
                not isinstance(value, str) or value not in _CAPABILITIES for value in capabilities):
            _error(owner, key, 'capabilities 类型错误')
        result[key] = {
            'note': note,
            'metadata': {'owner': owner, 'declared': True, 'description': description,
                         'fields': normalized_fields, 'capabilities': list(dict.fromkeys(capabilities))},
        }
    return result


def _load_builtin():
    try:
        data = json.loads(Path(__file__).with_name('reply_fields.json').read_text(encoding='utf-8'))
        if not isinstance(data, dict) or type(data.get('schema')) is not int or data['schema'] != 1:
            raise TypeError('schema 类型错误')
        modules = data.get('modules')
        if not isinstance(modules, dict) or set(modules) != _OFFICIAL_OWNERS:
            raise TypeError('modules 类型错误')
        result = {}
        for owner, replies in modules.items():
            entries = _normalize(owner, replies, builtin=True)
            if result.keys() & entries.keys():
                raise ValueError('官方回复键冲突')
            result.update(entries)
        return result, False
    except (OSError, UnicodeError, ValueError, TypeError) as exc:
        logging.getLogger(__name__).warning('回复字段元数据加载失败（%s），仍可手工编辑回复', type(exc).__name__)
        return {}, True


# OPK 解包目录在 init_after 前可能被移除；仅在模块导入时读取静态资源。
_BUILTIN, _BUILTIN_FAILED = _load_builtin()


class ReplyFieldRegistry:
    def __init__(self):
        self._owners = {}
        self._lock = threading.RLock()

    def register(self, owner, replies):
        """Atomically replace one owner's declarations; never change live replies."""
        if not isinstance(owner, str) or not owner.isidentifier():
            _error('<owner>', '', 'owner 类型错误')
        normalized = _normalize(owner, replies)
        with self._lock:
            if _BUILTIN_FAILED:
                _error(owner, '', '内置声明不可用', conflict=True)
            if owner in _OFFICIAL_OWNERS:
                _error(owner, '', '官方 owner 冲突', conflict=True)
            for key in normalized:
                if key in _BUILTIN or any(
                        key in entries for name, entries in self._owners.items() if name != owner):
                    _error(owner, key, '回复键冲突', conflict=True)
            self._owners[owner] = normalized

    def snapshot(self, active_owners):
        """Return isolated transport values for owners still loaded in OlivOS."""
        active = set(active_owners)
        with self._lock:
            entries = {key: value for key, value in _BUILTIN.items()
                       if value['metadata']['owner'] in active}
            for owner, replies in self._owners.items():
                if owner in active:
                    entries.update(replies)
            return copy.deepcopy(entries)

    def note_map(self, active_owners):
        """Return immutable note strings for active owners without deep copying metadata."""
        active = set(active_owners)
        with self._lock:
            notes = {key: value['note'] for key, value in _BUILTIN.items()
                     if value['metadata']['owner'] in active and value['note']}
            for owner, replies in self._owners.items():
                if owner in active:
                    for key, value in replies.items():
                        if value['note']:
                            notes[key] = value['note']
                        else:
                            notes.pop(key, None)
            return notes

    def get(self, key, active_owners):
        """Return an isolated declaration for a single reply key, or None."""
        active = set(active_owners)
        with self._lock:
            for owner, replies in self._owners.items():
                if owner in active and key in replies:
                    return copy.deepcopy(replies[key])
            builtin = _BUILTIN.get(key)
            if builtin and builtin['metadata']['owner'] in active:
                return copy.deepcopy(builtin)
            return None


def undeclared_metadata():
    return {'owner': None, 'declared': False,
            'description': '可手工编辑回复内容',
            'fields': [], 'capabilities': list(DEFAULT_CAPABILITIES)}


def reply_tools():
    return copy.deepcopy(list(REPLY_TOOLS))


REGISTRY = ReplyFieldRegistry()
register_reply_fields = REGISTRY.register
