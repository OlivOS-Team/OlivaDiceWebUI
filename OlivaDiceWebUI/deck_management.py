"""Cross-platform deck file and Extiverse operations."""

import io
import os
import re
import struct
import zipfile
import zlib
from pathlib import Path
from urllib.parse import urlsplit

from . import service

KINDS = {
    'classic': ('deckclassic', {'.json', '.json5'}),
    'yaml': ('deckyaml', {'', '.yaml', '.yml'}),
    'excel': ('deckexcel', {'.xlsx', '.xls'}),
}
MAX_DECK_BYTES = 100 * 1024 * 1024
MAX_MARKET_TOTAL_BYTES = MAX_DECK_BYTES


def _scope(proc, bot):
    service._check_account(proc, bot)
    return bot


def _filename(name):
    if not isinstance(name, str) or not name or len(name) > 180 or name in ('.', '..') or '..' in name or any(char in name for char in '/\\\0:'):
        raise service.InvalidInput('牌堆文件名无效')
    return name


def _folder(bot, kind):
    if kind not in KINDS:
        raise service.InvalidInput('牌堆类型无效')
    return Path(service._core().data.dataDirRoot) / bot / 'extend' / KINDS[kind][0]


def deck_files(proc, bot):
    _scope(proc, bot)
    with service.LOCK:
        results = []
        for kind in KINDS:
            folder = _folder(bot, kind)
            if not folder.is_dir():
                continue
            for path in folder.iterdir():
                if path.is_file() and path.suffix.lower() in KINDS[kind][1]:
                    groups = _loaded_groups(proc, bot, path.name)
                    results.append({'name': path.name, 'kind': kind, 'size': path.stat().st_size,
                                    'scope': bot, 'loaded': groups is not None,
                                    'groupCount': len(groups or [])})
        return sorted(results, key=lambda item: item['name'].lower())


def deck_folder(proc, bot):
    _scope(proc, bot)
    return str(Path(service._core().data.dataDirRoot) / bot / 'extend')


def _target(bot, kind, name):
    _filename(name)
    if kind not in KINDS or Path(name).suffix.lower() not in KINDS[kind][1]:
        raise service.InvalidInput('牌堆文件类型与扩展名不匹配')
    return _folder(bot, kind) / name


def _loaded_groups(proc, bot, name):
    core = service._core()
    data = getattr(core, 'drawCardData', None)
    if data is None:
        return None
    indexes = getattr(data, 'dictDeckIndex', {})
    targets = ['unity'] if bot == 'unity' else [service._content_hash(core, bot)]
    if bot == 'unity':
        targets.extend(service._content_hash(core, item) for item in service._bots(proc))
    for target in targets:
        index = indexes.get(target, {})
        if isinstance(index, dict):
            match = service._matching_deck(index, name)
            if match and match[1]:
                return match[1]
    return None


class _DeckVerifyError(service.InvalidInput):
    pass


def _validate_deck_upload(bot, kind, name, raw, max_bytes=None):
    if max_bytes is None:
        max_bytes = MAX_DECK_BYTES
    target = _target(bot, kind, name)
    if not isinstance(raw, bytes) or not raw or len(raw) > max_bytes:
        raise service.InvalidInput('牌堆文件为空或超过 {} MiB'.format(max_bytes // (1024 * 1024)))
    if kind == 'excel' and target.suffix.lower() == '.xlsx' and not raw.startswith(b'PK'):
        raise service.InvalidInput('XLSX 文件格式无效')
    return target


def _commit_deck_locked(proc, bot, target, kind, name, raw, verify=False, resources=None):
    core = service._core()
    target.parent.mkdir(parents=True, exist_ok=True)
    old = target.read_bytes() if target.exists() else None
    temporary = target.with_name(target.name + '.webui-upload.tmp')
    written_resources = []
    try:
        temporary.write_bytes(raw)
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    try:
        core.drawCard.reloadDeck()
        check_loaded = getattr(getattr(core, 'resourceCache', None), 'checkLoaded', None)
        if callable(check_loaded):
            # 坏文件可能保留旧索引，不能仅凭同名牌堆的 groups 判定新文件有效。
            try:
                check_loaded(bot, KINDS[kind][0], name)
            except ValueError as exc:
                raise _DeckVerifyError(str(exc)) from exc
        groups = _loaded_groups(proc, bot, name)
        if verify and not groups:
            raise _DeckVerifyError('下载内容不是可加载的牌堆，已自动回滚')
        if resources:
            root = Path('data')
            for relative, content in resources:
                path = root / relative
                previous = path.read_bytes() if path.is_file() else None
                path.parent.mkdir(parents=True, exist_ok=True)
                written_resources.append((path, previous))
                path.write_bytes(content)
    except Exception:
        for path, previous in reversed(written_resources):
            try:
                if previous is None:
                    path.unlink(missing_ok=True)
                else:
                    path.write_bytes(previous)
            except OSError:
                pass
        _restore_deck(core, target, old)
        raise
    return {'name': name, 'kind': kind, 'scope': bot, 'groups': groups or []}


def _restore_deck(core, target, old):
    if old is None:
        target.unlink(missing_ok=True)
    else:
        atomic = getattr(getattr(core, 'lazyDataStore', None), 'atomicBytes', None)
        if callable(atomic):
            atomic(str(target), old)
        else:
            target.write_bytes(old)
    core.drawCard.reloadDeck()


def install_file(proc, bot, kind, name, raw, verify=False):
    _scope(proc, bot)
    target = _validate_deck_upload(bot, kind, name, raw)
    with service.LOCK, service._io_lock():
        return _commit_deck_locked(proc, bot, target, kind, name, raw, verify=verify)


def remove_file(proc, bot, kind, name):
    _scope(proc, bot)
    target = _target(bot, kind, name)
    with service.LOCK, service._io_lock():
        if not target.is_file():
            raise service.InvalidInput('牌堆文件不存在')
        old = target.read_bytes()
        target.unlink()
        try:
            service._core().drawCard.reloadDeck()
        except Exception:
            _restore_deck(service._core(), target, old)
            raise
        return True


def _odyssey(proc):
    try:
        available = 'OlivaDiceOdyssey' in proc.get_plugin_list()
    except (AttributeError, TypeError):
        available = False
    if not available:
        return None
    import OlivaDiceOdyssey
    return OlivaDiceOdyssey


def _entry_catalog(data):
    result = []
    if not isinstance(data, dict):
        return result
    for kind in KINDS:
        entries = data.get(kind, [])
        if not isinstance(entries, list):
            continue
        for item in entries:
            if isinstance(item, dict) and isinstance(item.get('name'), str):
                result.append({'name': item['name'], 'kind': kind, 'author': str(item.get('author', '')),
                               'version': str(item.get('version', '')), 'description': str(item.get('desc', ''))})
    return result


def market(proc, refresh=False):
    odyssey = _odyssey(proc)
    if odyssey is None:
        return {'available': False, 'decks': []}
    with service.LOCK:
        cached = odyssey.webTool.gExtiverseDeck
    if refresh or not isinstance(cached, dict) or not cached:
        import requests
        url = odyssey.cnmodsData.strExtiverseDeckMain
        response = requests.get(url, timeout=15, proxies=service._core().webTool.get_system_proxy(),
                                headers={'User-Agent': service._core().data.bot_version_short_header})
        response.raise_for_status()
        cached = response.json()
        if not isinstance(cached, dict):
            raise service.InvalidInput('牌堆市场响应无效')
        with service.LOCK:
            odyssey.webTool.gExtiverseDeck = cached
    return {'available': True, 'decks': _entry_catalog(cached)}


def market_list(proc, refresh=False, query='', page=1, page_size=100):
    catalog = market(proc, refresh=refresh)
    if not catalog['available']:
        return {'available': False, 'total': 0, 'filtered': 0, 'page': 1, 'pageCount': 1, 'decks': []}
    all_decks = catalog['decks']
    q = query.lower() if isinstance(query, str) else ''
    if q:
        matched = [
            entry for entry in all_decks
            if q in '{} {} {}'.format(entry['name'], entry['author'], entry['description']).lower()
        ]
    else:
        matched = all_decks
    page_decks, current_page, page_count, _ = service._paginate(matched, page, page_size)
    return {
        'available': True,
        'total': len(all_decks),
        'filtered': len(matched),
        'page': current_page,
        'pageCount': page_count,
        'decks': page_decks,
    }


def _safe_url(url):
    if not isinstance(url, str) or urlsplit(url).scheme != 'https' or not urlsplit(url).netloc:
        raise service.InvalidInput('牌堆市场下载地址无效')
    return url


def _download(url, maximum):
    import requests
    core = service._core()
    data = bytearray()
    with requests.get(_safe_url(url), timeout=30, stream=True,
                      proxies=core.webTool.get_system_proxy(),
                      headers={'User-Agent': core.data.bot_version_short_header}) as response:
        response.raise_for_status()
        for chunk in response.iter_content(65536):
            data.extend(chunk)
            if len(data) > maximum:
                raise service.InvalidInput('下载内容过大')
    return bytes(data)


def _unicode_path_extra(info, raw_name):
    extra = info.extra
    offset = 0
    while offset + 4 <= len(extra):
        header_id, size = struct.unpack_from('<HH', extra, offset)
        end = offset + 4 + size
        if end > len(extra):
            break
        if header_id == 0x7075 and size > 5 and extra[offset + 4] == 1:
            expected_crc = struct.unpack_from('<I', extra, offset + 5)[0]
            if (zlib.crc32(raw_name) & 0xFFFFFFFF) == expected_crc:
                try:
                    return extra[offset + 9:end].decode('utf-8')
                except UnicodeDecodeError:
                    return None
        offset = end
    return None


def _decode_zip_name(info):
    # Check orig_filename first because ZipInfo.__init__ truncates info.filename at NUL
    # and replaces Windows os.sep ('\\', also a valid GBK trail byte) with '/'.
    raw_source = getattr(info, 'orig_filename', info.filename)
    if '\0' in raw_source:
        return raw_source
    if info.flag_bits & 0x800:
        return info.filename
    try:
        raw_name = raw_source.encode('cp437')
    except UnicodeEncodeError:
        return info.filename
    extra_name = _unicode_path_extra(info, raw_name)
    if extra_name is not None:
        return extra_name
    if raw_name.isascii():
        return raw_name.decode('ascii')
    utf8_name = None
    try:
        utf8_name = raw_name.decode('utf-8')
    except UnicodeDecodeError:
        pass
    # Prefer UTF-8 only when it contains 3/4-byte chars (e.g. CJK) so GBK words
    # whose bytes only collide with 2-byte UTF-8 (U+0080..U+07FF) stay GB18030.
    if utf8_name is not None and any(ord(ch) >= 0x800 for ch in utf8_name):
        return utf8_name
    try:
        return raw_name.decode('gb18030')
    except UnicodeDecodeError:
        pass
    return utf8_name if utf8_name is not None else info.filename


def _safe_resources(raw, max_bytes=None):
    if max_bytes is None:
        max_bytes = MAX_MARKET_TOTAL_BYTES
    limit_message = '牌堆及资源包总大小超过 {} MiB'.format(MAX_MARKET_TOTAL_BYTES // (1024 * 1024))
    resources = []
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        infos = archive.infolist()
        if sum(info.file_size for info in infos) > max_bytes:
            raise service.InvalidInput(limit_message)
        total_bytes = 0
        for info in infos:
            # Decode before directory detection so GBK names ending in 0x5c are not skipped on Windows.
            normalized = _decode_zip_name(info).replace('\\', '/')
            if not normalized or normalized.endswith('/'):
                continue
            path = Path(normalized)
            if path.is_absolute() or '..' in path.parts or ':' in normalized or '\0' in normalized or (info.external_attr >> 16) & 0o170000 == 0o120000:
                raise service.InvalidInput('牌堆资源包包含不安全路径')
            content = bytearray()
            with archive.open(info) as entry_file:
                for chunk in iter(lambda: entry_file.read(65536), b''):
                    content.extend(chunk)
                    total_bytes += len(chunk)
                    if total_bytes > max_bytes:
                        raise service.InvalidInput(limit_message)
            resources.append((path, bytes(content)))
    return resources


def market_install(proc, bot, kind, name):
    _scope(proc, bot)
    _filename(name)
    if kind not in KINDS:
        raise service.InvalidInput('牌堆类型无效')
    odyssey = _odyssey(proc)
    if odyssey is None:
        raise service.InvalidInput('需要 OlivaDiceOdyssey 才能安装市场牌堆')
    catalog = odyssey.webTool.gExtiverseDeck
    entries = catalog.get(kind, []) if isinstance(catalog, dict) else []
    if not isinstance(entries, list):
        entries = []
    entry = next((item for item in entries if isinstance(item, dict) and item.get('name') == name), None)
    if entry is None or not isinstance(entry.get('download_link'), list):
        raise service.InvalidInput('请先刷新市场并选择有效牌堆')
    links = entry['download_link']
    if not links:
        raise service.InvalidInput('此牌堆没有下载地址')
    limit_message = '牌堆及资源包总大小超过 {} MiB'.format(MAX_MARKET_TOTAL_BYTES // (1024 * 1024))
    last_error = None
    resource_files = None
    resource_download_bytes = 0
    resource_uncompressed_bytes = 0
    resource_urls = entry.get('resource_link', []) if isinstance(entry.get('resource_link'), list) else []
    ext = {'classic': '.json', 'yaml': '.yaml', 'excel': '.xlsx'}[kind]
    deck_filename = name + ext
    for link in links[:5]:
        try:
            data = _download(link, MAX_MARKET_TOTAL_BYTES)
            target = _validate_deck_upload(bot, kind, deck_filename, data, max_bytes=MAX_MARKET_TOTAL_BYTES)
        except Exception as exc:
            if isinstance(exc, service.InvalidInput) and str(exc) == '下载内容过大':
                last_error = service.InvalidInput(limit_message)
            else:
                last_error = exc
            continue
        if resource_files is None:
            resource_files = []
            for url in resource_urls:
                remaining_download = MAX_MARKET_TOTAL_BYTES - resource_download_bytes
                remaining_uncompressed = MAX_MARKET_TOTAL_BYTES - resource_uncompressed_bytes
                try:
                    resource_raw = _download(url, remaining_download)
                except service.InvalidInput as exc:
                    if str(exc) == '下载内容过大':
                        raise service.InvalidInput(limit_message) from None
                    raise
                resource_download_bytes += len(resource_raw)
                if resource_download_bytes > MAX_MARKET_TOTAL_BYTES:
                    raise service.InvalidInput(limit_message)
                extracted = _safe_resources(resource_raw, max_bytes=remaining_uncompressed)
                resource_uncompressed_bytes += sum(len(content) for _path, content in extracted)
                resource_files.extend(extracted)
        if len(data) + resource_download_bytes > MAX_MARKET_TOTAL_BYTES or len(data) + resource_uncompressed_bytes > MAX_MARKET_TOTAL_BYTES:
            last_error = service.InvalidInput(limit_message)
            continue
        try:
            with service.LOCK, service._io_lock():
                return _commit_deck_locked(
                    proc, bot, target, kind, deck_filename, data, verify=True, resources=resource_files
                )
        except _DeckVerifyError as exc:
            last_error = exc
    raise service.InvalidInput('牌堆下载或加载失败：{}'.format(last_error))
