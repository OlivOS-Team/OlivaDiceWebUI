try:
    from .reply_fields import REPLY_FIELD_API_VERSION, ReplyFieldRegistry
except ModuleNotFoundError as exc:
    if exc.name != __name__ + '.reply_fields':
        raise
    from OlivaDiceWebUI.reply_fields import REPLY_FIELD_API_VERSION, ReplyFieldRegistry


# 源码开发模式也保持两版各自注册，不受另一版插件初始化顺序影响。
_REPLY_FIELD_REGISTRY = ReplyFieldRegistry()
register_reply_fields = _REPLY_FIELD_REGISTRY.register

from . import main
