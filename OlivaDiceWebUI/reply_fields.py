"""Static reply-field descriptions and optional, memory-only plugin declarations."""

import copy
import json
import logging
import threading
from pathlib import Path


REPLY_FIELD_API_VERSION = 1
_CAPABILITIES = frozenset(('core_format', 'message_output', 'message_split'))
_OFFICIAL_OWNERS = frozenset((
    'OlivaDiceCore', 'OlivaDiceJoy', 'OlivaDiceMaster',
    'OlivaDiceLogger', 'OlivaDiceOdyssey', 'OlivaStoryCore',
))

REPLY_TOOLS = (
    {'id': 'newline', 'label': '换行', 'text': r'{\n}',
     'description': '同一条消息内换行；不产生新消息。', 'requires': ['core_format']},
    {'id': 'tab', 'label': '制表符', 'text': r'{\t}',
     'description': '插入制表符；客户端不保证列对齐。', 'requires': ['core_format']},
    {'id': 'split', 'label': '分条发送', 'text': '{SPLIT}',
     'description': '把前后内容分条发送，仍受分页数量、延迟等设置限制。',
     'requires': ['message_output', 'message_split']},
    {'id': 'random', 'label': '随机回复分隔', 'text': '|',
     'description': '仅插入一个竖线，无反斜杠。分开候选文案，运行时随机选择一段，不是依次发送。',
     'requires': ['core_format']},
    {'id': 'literal_pipe', 'label': '普通竖线', 'text': '{OR}',
     'description': '输出字面的竖线，不参与随机选择。', 'requires': ['core_format']},
    {'id': 'image', 'label': '图片', 'text': '[CQ:image,file=reply/图片名.png]',
     'description': '文件须放在运行 OlivOS 的机器上，不是浏览器所在机器。示例位置为 '
                    'OlivOS目录/data/images/reply/图片名.png；reply/ 只是建议目录。'
                    '子目录示例：data/images/reply/表情/开心.png 写成 file=reply/表情/开心.png。'
                    '可手工建立子文件夹，路径统一用 /，保留扩展名并注意 Linux 大小写。'
                    '相对路径不要再次加 data/images/。本按钮不上传、不创建文件夹、不验证文件存在；'
                    '插入成功不代表发送成功。文件名尽量避免 CQ 参数分隔符、方括号和竖线，'
                    '竖线在 Core 模板中还有随机分隔含义。图片发送取决于目标平台与适配器。',
     'requires': ['message_output'], 'selection': {'start': 21, 'end': 28}},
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
        if set(declaration) - allowed or not {'fields', 'capabilities'} <= set(declaration):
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
        capabilities = declaration['capabilities']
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


def undeclared_metadata():
    return {'owner': None, 'declared': False,
            'description': ('字段元数据不可用，仍可手工编辑回复。' if _BUILTIN_FAILED
                            else '插件未声明字段能力，仍可手工编辑回复；不保证变量或通用语法有效。'),
            'fields': [], 'capabilities': []}


def reply_tools():
    return copy.deepcopy(list(REPLY_TOOLS))


REGISTRY = ReplyFieldRegistry()
register_reply_fields = REGISTRY.register
