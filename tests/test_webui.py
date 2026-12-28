import base64
import errno
import http.client
import io
import json
import os
import sys
import tempfile
import threading
import types
import unittest
import zipfile
from http.server import HTTPServer
from pathlib import Path
from unittest.mock import patch


sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from OlivaDiceWebUI import bridge, chance_custom, deck_management, gui_parity, main, service  # noqa: E402
from OlivaDiceWebUIStandalone import main as standalone_main  # noqa: E402
from OlivaDiceWebUIStandalone import server as standalone_server  # noqa: E402


class FakeProc:
    Proc_data = {'bot_info_dict': {'bot-1': types.SimpleNamespace(
        id='123', platform={'platform': 'qq', 'model': 'onebot'})}}

    def get_plugin_list(self):
        return ['OlivaDiceCore', 'OlivaDiceMaster']


class ChanceProc(FakeProc):
    def get_plugin_list(self):
        return super().get_plugin_list() + ['ChanceCustom']


class WebUITest(unittest.TestCase):
    def setUp(self):
        bridge.clear_transfers()
        self.temp_dir = tempfile.TemporaryDirectory()
        self.saved_switches = []
        self.saved_replies = []
        fake = types.ModuleType('OlivaDiceCore')
        fake.console = types.SimpleNamespace(
            dictConsoleSwitch={'unity': {'globalEnable': 1}, 'bot-1': {'globalEnable': 1, 'extensionMode': 3, 'masterList': []}},
            saveConsoleSwitch=lambda: self.saved_switches.append(True),
            dictBackupConfig={'unity': {'isBackup': 0, 'startDate': '2026-09-17',
                                        'passDay': 1, 'backupTime': '04:00:00', 'maxBackupCount': 1}},
            saveBackupConfig=lambda: self.saved_switches.append('backup'),
            getAllAccountRelations=lambda: {},
            dictConsoleSwitchTemplate={'default': {'globalEnable': 1, 'masterList': [], 'noticeGroupList': [], 'pulseUrlList': []}},
            dictBackupConfigTemplate={'default': {'isBackup': 0, 'startDate': '', 'passDay': 1, 'backupTime': '04:00:00', 'maxBackupCount': 1}},
        )
        fake.data = types.SimpleNamespace(dataDirRoot=self.temp_dir.name, bot_content={'masterKey': 'test-key'})
        fake.msgCustom = types.SimpleNamespace(
            dictStrCustom={'strHello': '默认回复'},
            dictStrCustomDict={'bot-1': {'strHello': '你好'}},
            dictStrCustomUpdateDict={'bot-1': {}},
        )
        fake.msgCustomManager = types.SimpleNamespace(
            saveMsgCustomByBotHash=lambda bot: self.saved_replies.append(bot),
        )
        fake.helpDocData = types.SimpleNamespace(
            dictHelpDoc={'bot-1': {'default': '帮助'}},
            dictHelpDocDefault={'bot-1': {}},
            dictHelpDocTemp={'default': '帮助'},
        )
        fake.helpDoc = types.SimpleNamespace(
            setHelpDocByBotHash=lambda bot, key, value: (
                fake.helpDocData.dictHelpDoc[bot].update({key: value}),
                fake.helpDocData.dictHelpDocDefault[bot].update({key: value})),
            delHelpDocByBotHash=lambda bot, key: (
                fake.helpDocData.dictHelpDoc[bot].pop(key),
                fake.helpDocData.dictHelpDocDefault[bot].pop(key)),
            saveHelpDocByBotHash=lambda bot: self.saved_replies.append(('help', bot)),
        )
        fake.drawCardData = types.SimpleNamespace(
            dictDeckTemp={'基础': ['X']},
            dictDeck={'bot-1': {'基础': ['X'], 'A': ['B']}, 'unity': {'基础': ['X'], 'Global': ['G']}},
            dictDeckIndex={'bot-1': {'sample.json': ['A', 'B']}, 'unity': {'shared.json': ['Global']}},
        )
        fake.drawCard = types.SimpleNamespace(reloadDeck=lambda: None)
        self.previous = sys.modules.get('OlivaDiceCore')
        sys.modules['OlivaDiceCore'] = fake
        self.fake = fake

    def tearDown(self):
        bridge.clear_transfers()
        self.temp_dir.cleanup()
        if self.previous is None:
            del sys.modules['OlivaDiceCore']
        else:
            sys.modules['OlivaDiceCore'] = self.previous

    def test_service_persists_and_validates(self):
        self.assertEqual(service.set_switch(FakeProc(), 'bot-1', 'globalEnable', 0), 0)
        self.assertEqual(self.saved_switches, [True])
        self.assertEqual(service.set_reply(FakeProc(), 'bot-1', 'strHello', '新的回复'), '新的回复')
        self.assertEqual(self.fake.msgCustom.dictStrCustomUpdateDict['bot-1']['strHello'], '新的回复')
        self.assertEqual(self.saved_replies, ['bot-1'])
        with self.assertRaises(service.InvalidInput):
            service.set_switch(FakeProc(), 'bot-1', 'globalEnable', True)
        with self.assertRaises(service.InvalidInput):
            service.set_reply(FakeProc(), 'bot-1', 'unknown', 'x')

    def test_reply_modified_compares_default_text(self):
        # '你好' differs from the default '默认回复' even though the overwrite ledger is empty.
        hello = next(item for item in service.replies(FakeProc(), 'bot-1') if item['key'] == 'strHello')
        self.assertTrue(hello['modified'])
        self.assertEqual(hello['default'], '默认回复')
        self.assertTrue(hello['field_metadata']['declared'])
        self.assertEqual(hello['field_metadata']['owner'], 'OlivaDiceCore')
        self.assertEqual(hello['field_metadata']['fields'], [])
        # Saving the default text unmarks the reply and drops the stale ledger entry.
        service.set_reply(FakeProc(), 'bot-1', 'strHello', '默认回复')
        hello = next(item for item in service.replies(FakeProc(), 'bot-1') if item['key'] == 'strHello')
        self.assertFalse(hello['modified'])
        self.assertNotIn('strHello', self.fake.msgCustom.dictStrCustomUpdateDict['bot-1'])
        # Custom keys without a default always count as modified.
        gui_parity.replies_apply(FakeProc(), 'bot-1', 'add', key='strMine', value='自定义')
        mine = next(item for item in service.replies(FakeProc(), 'bot-1') if item['key'] == 'strMine')
        self.assertTrue(mine['modified'])
        self.assertIsNone(mine['default'])
        self.assertFalse(mine['field_metadata']['declared'])
        self.assertEqual(
            mine['field_metadata']['capabilities'],
            ['core_format', 'message_output', 'message_split'],
        )

    def test_more_than_one_thousand_replies_are_available(self):
        values = {f'strCustom{index:04d}': f'回复 {index}' for index in range(1001)}
        self.fake.msgCustom.dictStrCustomDict['bot-1'] = values
        result = service.replies(FakeProc(), 'bot-1')
        self.assertEqual(len(result), 1001)
        self.assertEqual(result[-1]['key'], 'strCustom1000')

    def _install_fake_chance_custom(self):
        saved = []
        module = types.ModuleType('ChanceCustom')
        module.main = types.SimpleNamespace(version='0.2.21')
        module.load = types.SimpleNamespace(
            dictCustomData={
                'dataVersion': 2,
                'data': {
                    'unity': {'hello': {'key': 'hello', 'division': '1', 'matchType': 'full',
                                        'matchPlace': '3', 'priority': 10, 'value': 'world'}},
                    'bot-1': {},
                },
                'defaultVar': {
                    'unity': {'一天上限': '日上限', '一周上限': '周上限', '一月上限': '月上限',
                              '一次间隔': '一次冷却', '回复间隔': '回复冷却', '权限限制': '无权限'},
                    'bot-1': {'一天上限': '', '一周上限': '', '一月上限': '',
                              '一次间隔': '', '回复间隔': '', '权限限制': ''},
                },
                'ccpkList': {'unity': {}, 'bot-1': {}},
            },
            saveCustomData=lambda: saved.append(True),
        )
        previous = sys.modules.get('ChanceCustom')
        sys.modules['ChanceCustom'] = module
        def restore():
            if previous is None:
                sys.modules.pop('ChanceCustom', None)
            else:
                sys.modules['ChanceCustom'] = previous
        self.addCleanup(restore)
        return module, saved

    def test_chance_custom_rule_defaults_and_revision_guard(self):
        module, saved = self._install_fake_chance_custom()
        proc = ChanceProc()
        initial = chance_custom.snapshot(proc, 'bot-1')
        self.assertTrue(initial['available'])
        self.assertTrue(initial['defaults'][0]['inherited'])
        self.assertEqual(initial['defaults'][0]['effective'], '日上限')
        rule = {'key': 'dice', 'division': '123*456', 'matchType': 'perfix',
                'matchPlace': '1', 'priority': 7, 'value': 'result'}
        chance_custom.change_rule(proc, 'bot-1', 'create', rule, revision=initial['revision'])
        self.assertEqual(module.load.dictCustomData['data']['bot-1']['dice']['matchType'], 'perfix')
        with self.assertRaisesRegex(service.InvalidInput, '关键词不能为空'):
            chance_custom.change_rule(proc, 'bot-1', 'create', {**rule, 'key': '', 'value': ''})
        chance_custom.change_rule(proc, 'bot-1', 'create', {**rule, 'key': 'short', 'value': ''})
        self.assertEqual(module.load.dictCustomData['data']['bot-1']['short']['value'], '')
        chance_custom.change_rule(proc, 'bot-1', 'update', {**rule, 'value': ''}, original_key='dice')
        self.assertEqual(module.load.dictCustomData['data']['bot-1']['dice']['value'], '')
        chance_custom.change_rule(proc, 'bot-1', 'update', {**rule, 'value': 'x'}, original_key='dice')
        self.assertEqual(module.load.dictCustomData['data']['bot-1']['dice']['value'], 'x')
        after_rule = chance_custom.snapshot(proc, 'bot-1')
        defaults = {item['key']: '账号-' + item['key'] for item in after_rule['defaults']}
        chance_custom.set_defaults(proc, 'bot-1', defaults, after_rule['revision'])
        self.assertEqual(chance_custom.snapshot(proc, 'bot-1')['defaults'][0]['value'], '账号-一天上限')
        with self.assertRaisesRegex(service.InvalidInput, '其他窗口'):
            chance_custom.change_rule(proc, 'bot-1', 'delete', original_key='dice',
                                      revision=initial['revision'])
        with self.assertRaisesRegex(service.InvalidInput, '正则'):
            chance_custom.change_rule(proc, 'bot-1', 'create',
                                      {**rule, 'key': '(', 'matchType': 'reg'},
                                      revision=chance_custom.snapshot(proc, 'bot-1')['revision'])
        self.assertEqual(len(saved), 5)

    def test_chance_custom_ccpk_round_trip_and_safe_uninstall(self):
        module, _saved = self._install_fake_chance_custom()
        proc = ChanceProc()
        package = {
            'type': 'ccpk', 'dataVersion': 2,
            'info': {'name': '示例包', 'author': '作者', 'version': '1', 'info': '说明'},
            'data': {'packed': {'key': 'packed', 'division': '1', 'matchType': 'contain',
                                'matchPlace': '3', 'priority': 0, 'value': '原值'}},
        }
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, 'w', zipfile.ZIP_DEFLATED) as archive:
            archive.writestr('data.json', json.dumps(package, ensure_ascii=False))
        initial = chance_custom.snapshot(proc, 'unity')
        chance_custom.import_package(proc, 'unity', 'sample.ccpk', stream.getvalue(), initial['revision'])
        installed = chance_custom.snapshot(proc, 'unity')
        self.assertEqual(installed['packages'][0]['ruleCount'], 1)
        raw, filename = chance_custom.export_package(proc, 'unity', {
            'info': {'name': '导出包', 'author': '', 'version': '1', 'info': ''},
            'keys': ['hello', 'packed'],
        })
        self.assertEqual(filename, '导出包.ccpk')
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            exported = json.loads(archive.read('data.json'))
        self.assertEqual(set(exported['data']), {'hello', 'packed'})
        module.load.dictCustomData['data']['unity']['packed']['value'] = '用户改值'
        changed = chance_custom.snapshot(proc, 'unity')
        result = chance_custom.manage_package(proc, 'unity', 'uninstall', '示例包', changed['revision'])
        self.assertEqual(result['retained'], ['packed'])
        self.assertEqual(module.load.dictCustomData['data']['unity']['packed']['value'], '用户改值')

    def test_chance_custom_rejects_unsafe_or_unsupported_packages(self):
        self._install_fake_chance_custom()
        proc = ChanceProc()
        for entries in ((('../data.json', '{}'),), (('data.json', '{}'), ('extra.txt', 'x'))):
            stream = io.BytesIO()
            with zipfile.ZipFile(stream, 'w') as archive:
                for name, value in entries:
                    archive.writestr(name, value)
            with self.assertRaises(service.InvalidInput):
                chance_custom.import_package(proc, 'unity', 'bad.ccpk', stream.getvalue())

    def test_chance_custom_official_bridge_routes_and_file_transfers(self):
        self._install_fake_chance_custom()
        proc = ChanceProc()
        initial = bridge.request(proc, {'method': 'GET', 'path': '/api/chance-custom?bot=unity'})
        self.assertEqual(initial['rules'][0]['key'], 'hello')
        bridge.request(proc, {'method': 'POST', 'path': '/api/chance-custom/rules', 'data': {
            'bot': 'unity', 'revision': initial['revision'], 'action': 'create',
            'rule': {'key': 'bridge', 'division': '1', 'matchType': 'full',
                     'matchPlace': '3', 'priority': 1, 'value': 'ok'},
        }})
        package = {
            'type': 'ccpk', 'dataVersion': 2,
            'info': {'name': '桥接包', 'author': '', 'version': '1', 'info': ''},
            'data': {'upload': {'key': 'upload', 'division': '1', 'matchType': 'full',
                                'matchPlace': '3', 'priority': 0, 'value': 'ok'}},
        }
        raw = io.BytesIO()
        with zipfile.ZipFile(raw, 'w') as archive:
            archive.writestr('data.json', json.dumps(package, ensure_ascii=False))
        context = {'session': 'chance-transfer'}
        latest = chance_custom.snapshot(proc, 'unity')
        started = bridge.upload_start({
            'path': '/api/chance-custom/packages/upload?bot=unity&revision={}'.format(latest['revision']),
            'name': 'bridge.ccpk', 'size': len(raw.getvalue()),
        }, context)
        bridge.upload_chunk({'transferId': started['transferId'], 'offset': 0,
                             'data': base64.b64encode(raw.getvalue()).decode()}, context)
        bridge.upload_finish(proc, {'transferId': started['transferId']}, context)
        exported = bridge.download_start(proc, {
            'path': '/api/chance-custom/packages/export?bot=unity',
            'data': {'info': {'name': '桥接导出', 'author': '', 'version': '1', 'info': ''},
                     'keys': ['hello', 'bridge', 'upload']},
        }, context)
        self.assertGreater(exported['size'], 0)
        chunk = bridge.download_chunk({'transferId': exported['transferId'], 'offset': 0}, context)
        with zipfile.ZipFile(io.BytesIO(base64.b64decode(chunk['data']))) as archive:
            self.assertEqual(len(json.loads(archive.read('data.json'))['data']), 3)

    def test_extended_service_routes_to_core_and_validates(self):
        proc = FakeProc()
        self.fake.console.getAllAccountRelations = lambda: {'offline-master': ['bot-1', 'offline-slave']}
        self.assertEqual(service.relations(proc)['relations'], [
            {'master': 'offline-master', 'slave': 'bot-1', 'masterOnline': False, 'slaveOnline': True},
            {'master': 'offline-master', 'slave': 'offline-slave', 'masterOnline': False, 'slaveOnline': False},
        ])
        self.assertIn('offline-slave', service.relations(proc)['accountHashes'])
        self.assertEqual(service.set_reply(proc, 'bot-1', 'strHello', reset=True), '默认回复')
        self.assertNotIn('strHello', self.fake.msgCustom.dictStrCustomUpdateDict['bot-1'])
        self.assertEqual(service.change_master(proc, 'bot-1', 'add', '456')[0]['id'], '456')
        self.assertEqual(service.change_master(proc, 'bot-1', 'remove', '456'), [])
        self.assertEqual(service.change_master(proc, 'bot-1', 'add', '4abc')[0]['id'], '4abc')
        self.assertEqual(service.change_master(proc, 'bot-1', 'remove', '4abc'), [])
        for invalid_id in ('', 'a-b', 'a' * 33):
            with self.assertRaises(service.InvalidInput):
                service.change_master(proc, 'bot-1', 'add', invalid_id)
        self.assertEqual(service.set_help_doc(proc, 'bot-1', '新词条', '内容'), '内容')
        self.assertEqual(service.help_docs(proc, 'bot-1')[-1]['key'], '新词条')
        service.set_help_doc(proc, 'bot-1', '新词条', delete=True)
        self.assertEqual(service.decks(proc, 'bot-1')[0]['name'], '内置牌堆')
        self.assertEqual(service.decks(proc, 'bot-1')[1]['count'], 2)
        self.assertEqual(service.deck_group_count(proc, 'bot-1'), 2)
        self.assertEqual(service.decks(proc, 'unity')[1]['name'], 'shared.json')
        self.assertEqual(service.deck_group_count(proc, 'unity'), 2)
        self.assertTrue(service.reload_decks(proc))
        self.assertEqual(service.set_backup(proc, {'isBackup': 1, 'startDate': '2026-09-17',
            'passDay': 2, 'backupTime': '05:00:00', 'maxBackupCount': 3})['settings']['passDay'], 2)
        with self.assertRaises(service.InvalidInput):
            service.set_backup(proc, {'isBackup': 1})

    def test_help_import_export_only_touches_current_account(self):
        original = FakeProc.Proc_data
        FakeProc.Proc_data = {'bot_info_dict': {
            'bot-1': types.SimpleNamespace(id='123', platform={'platform': 'qq', 'model': 'onebot'}),
            'bot-2': types.SimpleNamespace(id='456', platform={'platform': 'qq', 'model': 'onebot'}),
        }}
        self.fake.helpDocData.dictHelpDoc['bot-2'] = {'default': '帮助2'}
        self.fake.helpDocData.dictHelpDocDefault['bot-2'] = {}
        proc = FakeProc()
        try:
            service.set_help_doc(proc, 'bot-1', '自定义', '账号一')
            self.assertEqual(service.export_help_docs(proc, 'bot-1'), {'自定义': '账号一'})
            self.assertEqual(service.export_help_docs(proc, 'bot-2'), {})
            service.import_help_docs(proc, 'bot-2', {'helpdoc': {'导入词': '账号二'}})
            self.assertEqual(service.export_help_docs(proc, 'bot-2'), {'导入词': '账号二'})
            self.assertEqual(service.export_help_docs(proc, 'bot-1'), {'自定义': '账号一'})
            self.assertEqual(self.fake.helpDocData.dictHelpDoc['bot-1']['自定义'], '账号一')
            self.assertNotIn('导入词', self.fake.helpDocData.dictHelpDoc['bot-1'])
            exported = bridge.request(proc, {'method': 'GET', 'path': '/api/help/export?bot=bot-1'})
            self.assertEqual(exported['docs'], {'自定义': '账号一'})
            bridge.request(proc, {'method': 'POST', 'path': '/api/help/manage',
                                  'data': {'bot': 'bot-1', 'action': 'import', 'data': {'extra': '更多'}}})
            self.assertEqual(service.export_help_docs(proc, 'bot-1')['extra'], '更多')
            self.assertNotIn('extra', service.export_help_docs(proc, 'bot-2'))
            with self.assertRaises(service.InvalidInput):
                bridge.request(proc, {'method': 'POST', 'path': '/api/help/manage',
                                      'data': {'bot': 'bot-1', 'action': 'reset'}})
        finally:
            FakeProc.Proc_data = original

    def test_help_modified_compares_default_text(self):
        proc = FakeProc()
        docs = {item['key']: item for item in service.help_docs(proc, 'bot-1')}
        self.assertFalse(docs['default']['modified'])
        self.assertEqual(docs['default']['default'], '帮助')
        self.fake.helpDocData.dictHelpDoc['bot-1']['default'] = '覆盖'
        self.fake.helpDocData.dictHelpDocDefault['bot-1']['default'] = '覆盖'
        docs = {item['key']: item for item in service.help_docs(proc, 'bot-1')}
        self.assertTrue(docs['default']['modified'])
        self.fake.helpDocData.dictHelpDocDefault['bot-1']['default'] = '帮助'
        self.fake.helpDocData.dictHelpDoc['bot-1']['default'] = '帮助'
        docs = {item['key']: item for item in service.help_docs(proc, 'bot-1')}
        self.assertFalse(docs['default']['modified'])
        self.assertTrue(docs['default']['custom'])
        service.set_help_doc(proc, 'bot-1', '新词条', '内容')
        extra = next(item for item in service.help_docs(proc, 'bot-1') if item['key'] == '新词条')
        self.assertTrue(extra['modified'])
        self.assertIsNone(extra['default'])

    def test_offline_master_help_docs_are_editable(self):
        proc = FakeProc()
        self.fake.console.getAllAccountRelations = lambda: {'offline-master': ['bot-1']}
        self.fake.helpDocData.dictHelpDocTemp = {'default': '内置'}
        path = Path(self.temp_dir.name) / 'offline-master' / 'console'
        path.mkdir(parents=True)
        (path / 'helpdocDefault.json').write_text(
            json.dumps({'自定义': '离线主账号'}, ensure_ascii=False), encoding='utf-8')
        docs = service.help_docs(proc, 'offline-master')
        self.assertEqual({item['key']: item['value'] for item in docs},
                         {'default': '内置', '自定义': '离线主账号'})
        self.assertTrue(next(item for item in docs if item['key'] == '自定义')['custom'])
        self.assertEqual(service.set_help_doc(proc, 'offline-master', '新增', '仅帮助页'), '仅帮助页')
        self.assertEqual(service.export_help_docs(proc, 'offline-master')['新增'], '仅帮助页')
        with self.assertRaises(service.InvalidInput):
            service.help_docs(proc, 'unknown-bot')
        with self.assertRaises(service.InvalidInput):
            service.set_reply(proc, 'offline-master', 'strHello', 'x')

    def test_offline_accounts_can_link_and_unlink(self):
        proc = FakeProc()
        links = {'offline-master': ['offline-slave']}
        self.fake.console.dictConsoleSwitch['offline-new'] = {}
        self.fake.console.getAllAccountRelations = lambda: links
        master = types.ModuleType('OlivaDiceMaster')
        calls = []

        def link(slave, host, bots):
            calls.append(('link', slave, host, bots))
            links.setdefault(host, []).append(slave)
            return True, 'ok'

        def unlink(slave, host, bots):
            calls.append(('unlink', slave, host, bots))
            for slaves in links.values():
                if slave in slaves:
                    slaves.remove(slave)
            return True, 'ok'

        master.accountManager = types.SimpleNamespace(linkAccount=link, unlinkAccount=unlink)
        with patch.dict(sys.modules, {'OlivaDiceMaster': master}):
            with self.assertRaisesRegex(service.InvalidInput, '已保存的账号列表'):
                service.change_relation(proc, 'link', 'unknown', 'offline-master')
            service.change_relation(proc, 'link', 'offline-new', 'offline-master')
            service.change_relation(proc, 'unlink', 'offline-slave')
            with self.assertRaisesRegex(service.InvalidInput, '账号关系不存在'):
                service.change_relation(proc, 'unlink', 'offline-slave')
        self.assertEqual(calls, [
            ('link', 'offline-new', 'offline-master', None),
            ('unlink', 'offline-slave', None, None),
        ])

    def test_gui_config_and_reply_batch_operations(self):
        proc = FakeProc()
        self.assertEqual(next(item for item in service.switches(proc, 'bot-1') if item['key'] == 'extensionMode')['value'], 3)
        self.assertEqual(service.set_switch(proc, 'bot-1', 'extensionMode', 5), 5)
        self.assertEqual(gui_parity.config_apply(proc, 'bot-1', 'import', {'extensionMode': 7})['extensionMode'], 7)
        self.assertEqual(gui_parity.config_apply(proc, 'bot-1', 'import', {'globalEnable': 0})['globalEnable'], 0)
        with self.assertRaises(service.InvalidInput):
            gui_parity.config_apply(proc, 'bot-1', 'import', {'globalEnable': 'off'})
        gui_parity.config_apply(proc, 'bot-1', 'reset-key', key='extensionMode')
        self.assertNotIn('extensionMode', self.fake.console.dictConsoleSwitch['bot-1'])
        self.assertEqual(gui_parity.config_apply(proc, 'bot-1', 'reset')['globalEnable'], 1)
        self.assertEqual(gui_parity.replies_apply(proc, 'bot-1', 'add', key='strExtra', value='新回复')['strExtra'], '新回复')
        self.assertEqual(gui_parity.replies_apply(proc, 'bot-1', 'reset')['strExtra'], '新回复')
        self.assertEqual(self.fake.msgCustom.dictStrCustomUpdateDict['bot-1']['strExtra'], '新回复')
        self.assertNotIn('strExtra', gui_parity.replies_apply(proc, 'bot-1', 'delete', key='strExtra'))
        self.assertEqual(gui_parity.replies_apply(proc, 'bot-1', 'import', {'strHello': '导入内容'})['strHello'], '导入内容')
        self.assertEqual(gui_parity.replies_apply(proc, 'bot-1', 'reset')['strHello'], '默认回复')
        self.assertEqual(gui_parity.recover_modules(proc, 'bot-1', ['OlivaDiceCore']), ['OlivaDiceCore'])
        self.assertEqual(gui_parity.master_command(), '.master test-key')

    def test_stale_forms_cannot_replace_published_changes(self):
        proc = FakeProc()
        bot = 'bot-1'
        config = gui_parity.config_snapshot(proc, bot)
        settings = service.backup(proc)['settings']
        replies = service.reply_list(proc, bot)
        docs = service.help_doc_list(proc, bot)
        service.set_switch(proc, bot, 'globalEnable', 0)
        service.set_backup(proc, {**settings, 'passDay': 2})
        service.set_reply(proc, bot, 'strHello', '新版回复')
        service.set_help_doc(proc, bot, 'default', '新版帮助')
        changes = [
            ('switches', dict(key='globalEnable', value=1, expected=1)),
            ('config', dict(action='reset', expected=config)),
            ('backup', dict(settings=settings, expected=settings)),
            ('backup/manage', dict(action='reset', expected=settings)),
            ('replies', dict(key='strHello', value='旧版回复', expected='你好')),
            ('replies/manage', dict(action='reset', revision=replies['revision'])),
            ('help', dict(key='default', action='delete', expected='帮助')),
            ('help/manage', dict(action='import', data={'default': '旧版帮助'}, revision=docs['revision'])),
        ]
        for route, payload in changes:
            with self.subTest(route=route), self.assertRaisesRegex(service.InvalidInput, '刷新'):
                bridge.request(proc, {'method': 'POST', 'path': '/api/' + route, 'data': {'bot': bot, **payload}})
        self.assertEqual(gui_parity.config_snapshot(proc, bot)['globalEnable'], 0)
        self.assertEqual(service.backup(proc)['settings']['passDay'], 2)
        self.assertEqual(service.reply_item(proc, bot, 'strHello')['value'], '新版回复')
        self.assertEqual(service.help_doc_item(proc, bot, 'default')['value'], '新版帮助')

    def test_single_reply_save_cannot_advance_a_stale_batch_revision(self):
        proc = FakeProc()
        bot = 'bot-1'
        initial = service.reply_list(proc, bot)['revision']
        gui_parity.replies_apply(proc, bot, 'add', key='strOther', value='另一个窗口')
        payload = {'bot': bot, 'key': 'strHello', 'expected': '你好', 'value': '新回复', 'revision': initial}
        for action in ('save', 'reset'):
            with self.subTest(action=action), self.assertRaisesRegex(service.InvalidInput, '刷新'):
                bridge.request(proc, {'method': 'POST', 'path': '/api/replies', 'data': {**payload, 'action': action}})
        self.assertEqual(service.reply_item(proc, bot, 'strHello')['value'], '你好')
        payload['revision'] = service.reply_list(proc, bot)['revision']
        result = bridge.request(proc, {'method': 'POST', 'path': '/api/replies', 'data': payload})
        self.assertEqual(result['revision'], service.reply_list(proc, bot)['revision'])
        self.assertEqual(service.reply_item(proc, bot, 'strOther')['value'], '另一个窗口')

    def test_generated_help_is_read_only_while_it_masks_an_override(self):
        proc = FakeProc()
        bot = 'bot-1'
        key = '扩展牌堆 sample'
        service.set_help_doc(proc, bot, key, '原始覆盖')
        self.fake.drawCard.deckHelp = lambda *_: {key: '派生列表'}
        self.fake.helpDocData.dictHelpDoc[bot][key] = '派生列表'
        self.assertTrue(service.help_doc_list(proc, bot, selected=key)['selectedItem']['readOnly'])
        self.assertTrue(service.help_doc_item(proc, bot, key)['readOnly'])
        with self.assertRaisesRegex(service.InvalidInput, '自动生成'):
            service.set_help_doc(proc, bot, key, '无效覆盖')
        with self.assertRaisesRegex(service.InvalidInput, '自动生成'):
            service.set_help_doc(proc, bot, key, delete=True)
        with self.assertRaisesRegex(service.InvalidInput, '自动生成'):
            service.import_help_docs(proc, bot, {'other': '不应写入', key: '无效覆盖'})
        self.assertEqual(service.export_help_docs(proc, bot), {key: '原始覆盖'})
        self.fake.drawCard.deckHelp = lambda *_: {}
        self.assertEqual(service.set_help_doc(proc, bot, key, '新覆盖'), '新覆盖')

    def test_failed_help_import_does_not_leak_partial_updates(self):
        proc = FakeProc()
        bot = 'bot-1'
        service.set_help_doc(proc, bot, 'default', '原先帮助')
        with patch.object(self.fake.helpDoc, 'saveHelpDocByBotHash', side_effect=PermissionError):
            with self.assertRaises(PermissionError):
                service.import_help_docs(proc, bot, {'default': '不应生效', 'extra': '未保存'})
        self.assertEqual(service.export_help_docs(proc, bot), {'default': '原先帮助'})
        self.assertEqual(self.fake.helpDocData.dictHelpDoc[bot], {'default': '原先帮助'})

    def test_deck_file_scope_and_zip_path_validation(self):
        proc = FakeProc()
        deck_management.install_file(proc, 'bot-1', 'classic', 'mydeck.json', b'{"A":["B"]}')
        deck_management.install_file(proc, 'bot-1', 'yaml', 'oldstyle', b'A:\n  - B\n')
        self.assertEqual(deck_management.deck_files(proc, 'bot-1')[0]['name'], 'mydeck.json')
        self.assertEqual(len(deck_management.deck_files(proc, 'bot-1')), 2)
        self.assertEqual(deck_management.deck_files(proc, 'unity'), [])
        deck_management.install_file(proc, 'unity', 'classic', 'shared.json', b'{"Global":["G"]}')
        self.assertEqual(deck_management.deck_files(proc, 'unity')[0]['scope'], 'unity')
        with self.assertRaises(service.InvalidInput):
            deck_management.install_file(proc, 'bot-1', 'classic', '../evil.json', b'{}')
        self.assertTrue(deck_management.remove_file(proc, 'bot-1', 'classic', 'mydeck.json'))
        self.assertTrue(deck_management.remove_file(proc, 'unity', 'classic', 'shared.json'))
        with self.assertRaises(service.InvalidInput):
            gui_parity._check_zip(b'not a zip')
        invalid_zip = io.BytesIO()
        with zipfile.ZipFile(invalid_zip, 'w') as archive:
            archive.writestr('../outside.txt', 'escape')
        with self.assertRaises(service.InvalidInput):
            gui_parity._check_zip(invalid_zip.getvalue())
        with self.assertRaises(service.InvalidInput):
            deck_management.market_install(proc, 'bot-1', 'unknown', 'Example')

    def test_menu_uses_official_webui_bridge(self):
        replies = []
        event = types.SimpleNamespace(
            data=types.SimpleNamespace(
                namespace='OlivaDiceWebUI',
                event=bridge.EVENT_REQUEST,
                webui={'request_id': 'request-1', 'session': 'session-1'},
                payload={'method': 'GET', 'path': '/api/accounts'},
            ),
            send=lambda kind, request_id, payload: replies.append((kind, request_id, payload)) or True,
        )
        main.Event.menu(event, FakeProc())
        self.assertEqual(replies[0][0:2], ('webui', 'request-1'))
        self.assertTrue(replies[0][2]['ok'])
        self.assertEqual(replies[0][2]['result']['accounts'][1]['hash'], 'bot-1')

    def test_plugin_editions_have_distinct_registrations(self):
        root = Path(__file__).parents[1]
        official = json.loads((root / 'OlivaDiceWebUI/app.json').read_text(encoding='utf-8'))
        standalone_manifest = json.loads((root / 'OlivaDiceWebUIStandalone/app.json').read_text(encoding='utf-8'))
        self.assertEqual(official['name'], 'OlivaDice WebUI（官方接入版）')
        self.assertEqual(official['namespace'], 'OlivaDiceWebUI')
        self.assertEqual(standalone_manifest['name'], 'OlivaDice WebUI（独立服务版）')
        self.assertEqual(standalone_manifest['namespace'], 'OlivaDiceWebUIStandalone')
        self.assertNotEqual(official['namespace'], standalone_manifest['namespace'])
        self.assertEqual(standalone_server.CONFIG_DIR, Path('./plugin/data/OlivaDiceWebUIStandalone'))

    def test_standalone_menu_and_http_service(self):
        import webbrowser
        original_open = webbrowser.open
        opened = []
        webbrowser.open = lambda url: opened.append(url) or True
        try:
            event = types.SimpleNamespace(data=types.SimpleNamespace(event='OlivaDiceWebUIStandalone_001'))
            standalone_main.Event.menu(event, FakeProc())
            self.assertEqual(opened, ['http://127.0.0.1:8765/'])
        finally:
            webbrowser.open = original_open

        httpd = HTTPServer(('127.0.0.1', 0), standalone_server.handler_factory(FakeProc(), 'test-token'))
        original_port = standalone_server.PORT
        standalone_server.PORT = httpd.server_port
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            def request(path, headers=None):
                connection = http.client.HTTPConnection('127.0.0.1', httpd.server_port)
                connection.request('GET', path, headers=headers or {})
                response = connection.getresponse()
                body = response.read()
                connection.close()
                return response.status, body

            self.assertEqual(request('/api/accounts')[0], 401)
            status, body = request('/api/accounts', {'Authorization': 'Bearer test-token'})
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body)['accounts'][1]['hash'], 'bot-1')
            status, body = request('/api/summary?bot=bot-1', {'Authorization': 'Bearer test-token'})
            self.assertEqual(status, 200)
            summary_payload = json.loads(body)
            self.assertEqual(summary_payload['server']['port'], httpd.server_port)
            self.assertEqual(summary_payload['server']['bind'], standalone_server.BIND_HOST)
            self.assertIsInstance(summary_payload['server']['restartRequired'], bool)
            self.assertEqual(
                {k: v for k, v in summary_payload.items() if k != 'server'},
                {
                    'settings': 2,
                    'enabled': True,
                    'replies': 1,
                    'docs': 1,
                    'decks': 2,
                    'censorAvailable': False,
                    'censors': 0,
                    'chanceAvailable': False,
                    'chanceRules': 0,
                    'global': {
                        'settings': 1,
                        'enabled': True,
                        'censorAvailable': False,
                        'censors': 0,
                        'chanceAvailable': False,
                        'chanceRules': 0,
                        'backupAvailable': True,
                        'backupEnabled': True,
                        'backupPassDay': 1,
                    },
                    'masterCommand': '.master test-key',
                },
            )
            status, body = request('/api/replies?bot=bot-1', {'Authorization': 'Bearer test-token'})
            self.assertEqual(status, 200)
            reply_payload = json.loads(body)
            self.assertEqual(set(reply_payload), {'replies', 'reply_tools'})
            self.assertEqual(reply_payload['replies'][0]['field_metadata']['owner'], 'OlivaDiceCore')
            self.assertEqual(len(reply_payload['reply_tools']), 6)
            status, page = request('/')
            self.assertEqual(status, 200)
            self.assertIn(b'id="root"', page)
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join()
            standalone_server.PORT = original_port

    def test_standalone_network_settings_are_isolated(self):
        original = standalone_server.NETWORK_FILE
        standalone_server.NETWORK_FILE = Path(self.temp_dir.name) / 'network.json'
        try:
            with patch.dict(os.environ, {}, clear=True):
                saved = standalone_server.save_network({
                    'bind': '0.0.0.0', 'port': 9876,
                    'publicOrigin': 'http://192.168.1.10:9876',
                })
                self.assertEqual(saved['afterRestart']['port'], 9876)
                self.assertEqual(standalone_server._read_network()['bind'], '0.0.0.0')
        finally:
            standalone_server.NETWORK_FILE = original

    def test_standalone_defaults_to_all_interfaces(self):
        self.assertEqual(standalone_server.DEFAULT_NETWORK['bind'], '0.0.0.0')
        self.assertEqual(standalone_server.DEFAULT_NETWORK['port'], 8765)
        self.assertEqual(standalone_server.DEFAULT_NETWORK['publicOrigin'], '')

    def test_standalone_port_conflict_advances_and_persists_across_restart(self):
        original_port = standalone_server.PORT
        original_network_file = standalone_server.NETWORK_FILE
        standalone_server.PORT = 8765
        standalone_server.NETWORK_FILE = Path(self.temp_dir.name) / 'network.json'
        port_env = standalone_server.ENV_NETWORK['port']
        try:
            with patch.dict(os.environ, {}, clear=False) as environment:
                environment.pop(port_env, None)
                first_server = object()
                with patch.object(standalone_server, 'ThreadingHTTPServer',
                                  side_effect=[OSError(errno.EADDRINUSE, 'port in use'), first_server]) as factory:
                    httpd, selected_port, warning = standalone_server._bind_available_server(object())

                self.assertIs(httpd, first_server)
                self.assertEqual(selected_port, 8766)
                self.assertEqual(standalone_server.PORT, 8766)
                self.assertEqual(warning, '')
                self.assertEqual([call.args[0][1] for call in factory.call_args_list], [8765, 8766])
                self.assertEqual(standalone_server._read_network()['port'], 8766)
                self.assertEqual(standalone_main._local_url(), 'http://127.0.0.1:8766/')

                # Simulate a restart after another instance has freed 8765. The saved
                # 8766 is tried first, so startup order cannot steal this instance's port.
                standalone_server.PORT = standalone_server._read_network()['port']
                restarted_server = object()
                with patch.object(standalone_server, 'ThreadingHTTPServer',
                                  return_value=restarted_server) as restart_factory:
                    httpd, selected_port, warning = standalone_server._bind_available_server(object())
                self.assertIs(httpd, restarted_server)
                self.assertEqual(selected_port, 8766)
                self.assertEqual(restart_factory.call_args.args[0][1], 8766)
                self.assertEqual(warning, '')
        finally:
            standalone_server.PORT = original_port
            standalone_server.NETWORK_FILE = original_network_file

    def test_standalone_port_conflict_with_environment_override_warns_not_to_persist(self):
        original_port = standalone_server.PORT
        original_network_file = standalone_server.NETWORK_FILE
        standalone_server.PORT = 8765
        standalone_server.NETWORK_FILE = Path(self.temp_dir.name) / 'network-with-env.json'
        port_env = standalone_server.ENV_NETWORK['port']
        try:
            with patch.dict(os.environ, {port_env: '8765'}, clear=False):
                with patch.object(standalone_server, 'ThreadingHTTPServer',
                                  side_effect=[OSError(errno.EADDRINUSE, 'port in use'), object()]):
                    _, selected_port, warning = standalone_server._bind_available_server(object())
                self.assertEqual(selected_port, 8766)
                self.assertIn(port_env, warning)
                self.assertFalse(standalone_server.NETWORK_FILE.exists())
        finally:
            standalone_server.PORT = original_port
            standalone_server.NETWORK_FILE = original_network_file

    def test_standalone_port_binding_only_retries_address_in_use(self):
        original_port = standalone_server.PORT
        standalone_server.PORT = 8765
        try:
            with patch.object(standalone_server, 'ThreadingHTTPServer',
                              side_effect=OSError(errno.EACCES, 'permission denied')) as factory:
                with self.assertRaises(OSError):
                    standalone_server._bind_available_server(object())
            self.assertEqual(factory.call_count, 1)
        finally:
            standalone_server.PORT = original_port

    def test_standalone_wildcard_bind_without_public_origin(self):
        """A wildcard listener must be usable for plain LAN access with no domain."""
        accepted = standalone_server._validate_network(
            {'bind': '0.0.0.0', 'port': 8765, 'publicOrigin': ''})
        self.assertEqual(accepted['bind'], '0.0.0.0')
        self.assertEqual(accepted['publicOrigin'], '')
        saved = standalone_server._validate_network(
            {'bind': '127.0.0.1', 'port': 8765, 'publicOrigin': ''})
        self.assertEqual(saved['bind'], '127.0.0.1')
        with_origin = standalone_server._validate_network(
            {'bind': '0.0.0.0', 'port': 8765, 'publicOrigin': 'http://dice.example.com'})
        self.assertEqual(with_origin['publicOrigin'], 'http://dice.example.com')
        for wildcard in ('0.0.0.0/0', 'localhost', 'not-an-ip'):
            with self.assertRaises(ValueError):
                standalone_server._validate_network(
                    {'bind': wildcard, 'port': 8765, 'publicOrigin': ''})

    def test_standalone_public_origin_rejects_unnavigable_addresses(self):
        for value in ('0.0.0.0:8765', 'http://0.0.0.0:8765', 'http://[::]', 'ftp://x.test',
                      'http://x.test/path', 'http://user:pw@x.test'):
            with self.assertRaises(ValueError, msg=value):
                standalone_server._validate_network(
                    {'bind': '0.0.0.0', 'port': 8765, 'publicOrigin': value})

    def test_standalone_trusted_origins_cover_every_reachable_host(self):
        original = (standalone_server.BIND_HOST, standalone_server.BIND_IS_LOOPBACK,
                    standalone_server.PORT, standalone_server.PUBLIC_ORIGIN)
        try:
            standalone_server.PORT = 8765
            standalone_server.PUBLIC_ORIGIN = 'http://10.0.0.5:8765'
            standalone_server.BIND_HOST, standalone_server.BIND_IS_LOOPBACK = '0.0.0.0', False
            origins = standalone_server._trusted_origins()
            self.assertIn('127.0.0.1:8765', origins)
            self.assertIn('localhost:8765', origins)
            self.assertEqual(origins['10.0.0.5:8765'], 'http://10.0.0.5:8765')
        finally:
            (standalone_server.BIND_HOST, standalone_server.BIND_IS_LOOPBACK,
             standalone_server.PORT, standalone_server.PUBLIC_ORIGIN) = original

    def test_standalone_menu_opens_loopback_for_wildcard_bind(self):
        original = (standalone_server.BIND_HOST, standalone_server.BIND_IS_LOOPBACK, standalone_server.PORT)
        try:
            standalone_server.BIND_HOST, standalone_server.BIND_IS_LOOPBACK = '0.0.0.0', False
            self.assertEqual(standalone_main._local_url(), 'http://127.0.0.1:8765/')
            standalone_server.BIND_HOST, standalone_server.BIND_IS_LOOPBACK = '127.0.0.1', True
            self.assertEqual(standalone_main._local_url(), 'http://127.0.0.1:8765/')
            standalone_server.BIND_HOST, standalone_server.BIND_IS_LOOPBACK = '192.168.1.7', False
            self.assertEqual(standalone_main._local_url(), 'http://192.168.1.7:8765/')
        finally:
            standalone_server.BIND_HOST, standalone_server.BIND_IS_LOOPBACK, standalone_server.PORT = original

    def test_frontend_bundle_is_embedded_and_restorable(self):
        root = Path(__file__).parents[1]
        page = root / 'OlivaDiceWebUIStandalone/web/olivadice.html'
        self.assertTrue(page.is_file(), 'standalone frontend must be built before packaging')
        self.assertIn('olivadice.html', standalone_server.WEB_ASSETS)
        # Vite fingerprints the bundle names, so they change on every rebuild; assert on
        # the shape instead of pinning the current hashes.
        self.assertTrue(any(name.startswith('assets/olivadice-') and name.endswith('.js')
                            for name in standalone_server.WEB_ASSETS), sorted(standalone_server.WEB_ASSETS))
        self.assertTrue(any(name.startswith('assets/olivadice-') and name.endswith('.css')
                            for name in standalone_server.WEB_ASSETS), sorted(standalone_server.WEB_ASSETS))
        self.assertEqual(standalone_server.plugin_version(),
                         json.loads((root / 'OlivaDiceWebUIStandalone/app.json').read_text(encoding='utf-8'))['version'])
        self.assertEqual(bridge.plugin_version(),
                         json.loads((root / 'OlivaDiceWebUI/app.json').read_text(encoding='utf-8'))['version'])

    def test_frontend_bundle_survives_removed_plugin_tmp_directory(self):
        """OlivOS deletes plugin/tmp after import; assets must be rebuilt from memory."""
        with tempfile.TemporaryDirectory() as scratch:
            removed_root = Path(scratch) / 'web'
            original = standalone_server.WEB_ROOT
            standalone_server.WEB_ROOT = removed_root
            try:
                self.assertIsNone(standalone_server.restore_web_assets())
                for name in standalone_server.WEB_ASSETS:
                    self.assertTrue((removed_root / name).is_file(), name)
                httpd = HTTPServer(('127.0.0.1', 0), standalone_server.handler_factory(FakeProc(), 'test-token'))
                thread = threading.Thread(target=httpd.serve_forever, daemon=True)
                thread.start()
                try:
                    connection = http.client.HTTPConnection('127.0.0.1', httpd.server_port)
                    connection.request('GET', '/')
                    response = connection.getresponse()
                    body = response.read()
                    connection.close()
                    self.assertEqual(response.status, 200)
                    self.assertIn(b'id="root"', body)
                    self.assertIn('text/html', response.getheader('Content-Type'))
                finally:
                    httpd.shutdown()
                    httpd.server_close()
                    thread.join()
            finally:
                standalone_server.WEB_ROOT = original

    def test_frontend_bundle_is_served_without_any_disk_copy(self):
        """The in-memory snapshot alone must be able to answer requests."""
        with tempfile.TemporaryDirectory() as scratch:
            missing_root = Path(scratch) / 'never-written'
            original_root = standalone_server.WEB_ROOT
            original_restore = standalone_server.restore_web_assets
            standalone_server.WEB_ROOT = missing_root
            standalone_server.restore_web_assets = lambda: 'skip disk write'
            try:
                httpd = HTTPServer(('127.0.0.1', 0), standalone_server.handler_factory(FakeProc(), 'test-token'))
                thread = threading.Thread(target=httpd.serve_forever, daemon=True)
                thread.start()
                try:
                    stylesheet = next(name for name in standalone_server.WEB_ASSETS
                                      if name.startswith('assets/olivadice-') and name.endswith('.css'))
                    for path, marker in (('/', b'id="root"'), ('/' + stylesheet, b'')):
                        connection = http.client.HTTPConnection('127.0.0.1', httpd.server_port)
                        connection.request('GET', path)
                        response = connection.getresponse()
                        body = response.read()
                        connection.close()
                        self.assertEqual(response.status, 200, path)
                        self.assertTrue(body, path)
                        if marker:
                            self.assertIn(marker, body)
                finally:
                    httpd.shutdown()
                    httpd.server_close()
                    thread.join()
            finally:
                standalone_server.WEB_ROOT = original_root
                standalone_server.restore_web_assets = original_restore

    def test_standalone_reports_network_errors_as_bad_request(self):
        original = standalone_server.NETWORK_FILE
        standalone_server.NETWORK_FILE = Path(self.temp_dir.name) / 'network.json'
        try:
            httpd = HTTPServer(('127.0.0.1', 0), standalone_server.handler_factory(FakeProc(), 'test-token'))
            original_port = standalone_server.PORT
            standalone_server.PORT = httpd.server_port
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            try:
                body = json.dumps({'bind': 'localhost', 'port': 8765, 'publicOrigin': ''}).encode('utf-8')
                connection = http.client.HTTPConnection('127.0.0.1', httpd.server_port)
                connection.request('POST', '/api/server-config', body=body, headers={
                    'Authorization': 'Bearer test-token',
                    'Content-Type': 'application/json',
                    'Host': '127.0.0.1:{}'.format(httpd.server_port),
                })
                response = connection.getresponse()
                payload = json.loads(response.read())
                connection.close()
                self.assertEqual(response.status, 400)
                self.assertIn('监听地址', payload['error'])
            finally:
                httpd.shutdown()
                httpd.server_close()
                thread.join()
                standalone_server.PORT = original_port
        finally:
            standalone_server.NETWORK_FILE = original

    def test_bridge_reads_version_without_package_files(self):
        """app.json is gone once OlivOS removes plugin/tmp, so the version is cached."""
        self.assertFalse(hasattr(bridge.plugin_version, '__wrapped__'))
        original = bridge.APP_FILE
        bridge.APP_FILE = Path(self.temp_dir.name) / 'gone' / 'app.json'
        try:
            self.assertEqual(bridge.plugin_version(), bridge.APP_VERSION)
            self.assertIsInstance(bridge.plugin_version(), str)
            self.assertTrue(bridge.plugin_version())
        finally:
            bridge.APP_FILE = original

    def test_market_install_uses_selected_catalog_entry(self):
        module = types.ModuleType('OlivaDiceOdyssey')
        module.webTool = types.SimpleNamespace(gExtiverseDeck={
            'classic': [{'name': 'Example', 'download_link': [
                'https://bad.example.test/deck.json', 'https://example.test/deck.json']}],
        })
        original_module = sys.modules.get('OlivaDiceOdyssey')
        original_download = deck_management._download
        sys.modules['OlivaDiceOdyssey'] = module
        downloads = []
        def download(url, maximum):
            downloads.append(url)
            return b'<html>mirror error</html>' if 'bad.example' in url else b'{"A":["B"]}'
        deck_management._download = download
        target = Path(self.temp_dir.name) / 'bot-1/extend/deckclassic/Example.json'
        def reload_deck():
            try:
                groups = list(json.loads(target.read_text(encoding='utf-8')))
            except (OSError, ValueError):
                self.fake.drawCardData.dictDeckIndex['bot-1'].pop('Example', None)
            else:
                self.fake.drawCardData.dictDeckIndex['bot-1']['Example'] = groups
        self.fake.drawCard.reloadDeck = reload_deck
        class OdysseyProc(FakeProc):
            def get_plugin_list(self):
                return super().get_plugin_list() + ['OlivaDiceOdyssey']
        try:
            deck_management.market_install(OdysseyProc(), 'bot-1', 'classic', 'Example')
            self.assertEqual(target.read_bytes(), b'{"A":["B"]}')
            self.assertEqual(downloads, ['https://bad.example.test/deck.json', 'https://example.test/deck.json'])
            with self.assertRaises(service.InvalidInput):
                deck_management.market_install(OdysseyProc(), 'bot-1', 'yaml', 'Example')
        finally:
            deck_management._download = original_download
            if original_module is None:
                del sys.modules['OlivaDiceOdyssey']
            else:
                sys.modules['OlivaDiceOdyssey'] = original_module

    def test_deck_resource_zip_decoding_and_path_validation(self):
        import struct
        import zlib

        class RawNameZipInfo(zipfile.ZipInfo):
            def __init__(self, raw_name, flags=0, extra=b''):
                super().__init__(raw_name.decode('ascii', errors='replace'))
                self._raw_name = raw_name
                self._flags = flags
                self.extra = extra

            def _encodeFilenameFlags(self):
                return self._raw_name, self._flags

        raw_extra_base = b'fallback.png'
        extra_unicode = '牌堆/扩展字段.png'.encode('utf-8')
        extra_payload = struct.pack('<BI', 1, zlib.crc32(raw_extra_base) & 0xFFFFFFFF) + extra_unicode
        unicode_extra = struct.pack('<HH', 0x7075, len(extra_payload)) + extra_payload

        stream = io.BytesIO()
        with zipfile.ZipFile(stream, 'w', zipfile.ZIP_DEFLATED) as archive:
            # Windows legacy GBK entries (no UTF-8 flag bit 0x800).
            archive.writestr(RawNameZipInfo('密教模拟器/司辰/'.encode('gbk')), b'')
            archive.writestr(RawNameZipInfo('密教模拟器/司辰/日晷.png'.encode('gbk')), b'hour-img')
            # GBK bytes that are also valid UTF-8 must still decode as GB18030 when 0x800 is unset.
            archive.writestr(RawNameZipInfo('十/山.png'.encode('gbk')), b'ten-mountain')
            # GBK trail byte 0x5c ('\\') must be decoded before slash normalization and directory skipping.
            archive.writestr(RawNameZipInfo('乗/图.png'.encode('gbk')), b'trail-backslash')
            archive.writestr(RawNameZipInfo('密教模拟器/乗'.encode('gbk')), b'trail-file')
            # Standard UTF-8 entry with flag bit 0x800 stays untouched.
            archive.writestr('黑魂牌堆图包/图.png', b'utf8-flag')
            # Unflagged UTF-8 CJK (including sequences that are valid GB18030) prefers UTF-8.
            archive.writestr(RawNameZipInfo('司辰/无标记UTF8.png'.encode('utf-8')), b'utf8-unflagged')
            # Unflagged UTF-8 bytes mixing 2-byte and 3-byte chars that fail GB18030 fall back to UTF-8.
            archive.writestr(RawNameZipInfo('密教·司辰.png'.encode('utf-8')), b'utf8-fallback')
            # Info-ZIP 0x7075 Unicode Path extra field overrides unflagged fallback name.
            archive.writestr(RawNameZipInfo(raw_extra_base, extra=unicode_extra), b'extra-unicode')

        resources = dict((path.as_posix(), content) for path, content in deck_management._safe_resources(stream.getvalue()))
        self.assertEqual(resources, {
            '密教模拟器/司辰/日晷.png': b'hour-img',
            '十/山.png': b'ten-mountain',
            '乗/图.png': b'trail-backslash',
            '密教模拟器/乗': b'trail-file',
            '黑魂牌堆图包/图.png': b'utf8-flag',
            '司辰/无标记UTF8.png': b'utf8-unflagged',
            '密教·司辰.png': b'utf8-fallback',
            '牌堆/扩展字段.png': b'extra-unicode',
        })

        # Unsafe path traversal in legacy GBK and embedded NUL in UTF-8-flagged names must be rejected.
        for bad_name, bad_flags in (
            ('密教模拟器/../escape.png'.encode('gbk'), 0),
            (b'safe.png\x00../evil.png', 0x800),
        ):
            unsafe = io.BytesIO()
            with zipfile.ZipFile(unsafe, 'w', zipfile.ZIP_DEFLATED) as archive:
                archive.writestr(RawNameZipInfo(bad_name, flags=bad_flags), b'nope')
            with self.assertRaises(service.InvalidInput):
                deck_management._safe_resources(unsafe.getvalue())

        # End-to-end market_install extraction, failure atomicity, and single-lock commit.
        module = types.ModuleType('OlivaDiceOdyssey')
        module.webTool = types.SimpleNamespace(gExtiverseDeck={
            'classic': [{'name': 'Cultist', 'download_link': ['https://example.test/deck.json'],
                         'resource_link': ['https://example.test/res.zip']}],
        })
        original_module = sys.modules.get('OlivaDiceOdyssey')
        original_download = deck_management._download
        original_lock = service.LOCK
        original_cwd = os.getcwd()
        sys.modules['OlivaDiceOdyssey'] = module
        target = Path(self.temp_dir.name) / 'bot-1/extend/deckclassic/Cultist.json'

        class CountingLock:
            def __init__(self, inner):
                self._inner = inner
                self.entries = 0

            def __enter__(self):
                self.entries += 1
                return self._inner.__enter__()

            def __exit__(self, *args):
                return self._inner.__exit__(*args)

        spy_lock = CountingLock(original_lock)
        reload_calls = []

        def reload_deck():
            reload_calls.append(True)
            if target.is_file():
                self.fake.drawCardData.dictDeckIndex['bot-1']['Cultist'] = list(json.loads(target.read_text(encoding='utf-8')))
            else:
                self.fake.drawCardData.dictDeckIndex['bot-1'].pop('Cultist', None)

        self.fake.drawCard.reloadDeck = reload_deck

        class OdysseyProc(FakeProc):
            def get_plugin_list(self):
                return super().get_plugin_list() + ['OlivaDiceOdyssey']

        nul_zip = io.BytesIO()
        with zipfile.ZipFile(nul_zip, 'w', zipfile.ZIP_DEFLATED) as archive:
            archive.writestr(RawNameZipInfo(b'safe.png\x00../evil.png', flags=0x800), b'nope')

        try:
            os.chdir(self.temp_dir.name)
            # Failed resource validation must leave no deck installed.
            deck_management._download = lambda url, _max: nul_zip.getvalue() if url.endswith('.zip') else b'{"A":["B"]}'
            with self.assertRaises(service.InvalidInput):
                deck_management.market_install(OdysseyProc(), 'bot-1', 'classic', 'Cultist')
            self.assertFalse(target.exists())
            self.assertEqual(reload_calls, [])

            # Successful install commits deck and all resources inside one lock section.
            service.LOCK = spy_lock
            deck_management._download = lambda url, _max: stream.getvalue() if url.endswith('.zip') else b'{"A":["B"]}'
            deck_management.market_install(OdysseyProc(), 'bot-1', 'classic', 'Cultist')
            self.assertEqual(spy_lock.entries, 1)
            self.assertEqual((Path('data') / '密教模拟器/司辰/日晷.png').read_bytes(), b'hour-img')
            self.assertEqual((Path('data') / '十/山.png').read_bytes(), b'ten-mountain')
            self.assertEqual((Path('data') / '乗/图.png').read_bytes(), b'trail-backslash')
            self.assertEqual((Path('data') / '密教模拟器/乗').read_bytes(), b'trail-file')
            self.assertEqual((Path('data') / '黑魂牌堆图包/图.png').read_bytes(), b'utf8-flag')
            self.assertEqual((Path('data') / '司辰/无标记UTF8.png').read_bytes(), b'utf8-unflagged')
            self.assertEqual((Path('data') / '密教·司辰.png').read_bytes(), b'utf8-fallback')
            self.assertEqual((Path('data') / '牌堆/扩展字段.png').read_bytes(), b'extra-unicode')

            # Resource write failure rolls back the newly installed deck and previously written resources.
            target.unlink()
            existing_file = Path('data/rollback-existing.png')
            existing_file.write_bytes(b'old-content')
            collide_dir = Path('data/collide-dir')
            collide_dir.mkdir(parents=True, exist_ok=True)
            failing_zip = io.BytesIO()
            with zipfile.ZipFile(failing_zip, 'w', zipfile.ZIP_DEFLATED) as archive:
                archive.writestr('rollback-existing.png', b'new-content')
                archive.writestr('rollback-new.png', b'created-content')
                archive.writestr('collide-dir', b'boom')
            deck_management._download = lambda url, _max: failing_zip.getvalue() if url.endswith('.zip') else b'{"A":["B"]}'
            with self.assertRaises(OSError):
                deck_management.market_install(OdysseyProc(), 'bot-1', 'classic', 'Cultist')
            self.assertFalse(target.exists())
            self.assertEqual(existing_file.read_bytes(), b'old-content')
            self.assertFalse(Path('data/rollback-new.png').exists())
        finally:
            os.chdir(original_cwd)
            service.LOCK = original_lock
            deck_management._download = original_download
            if original_module is None:
                del sys.modules['OlivaDiceOdyssey']
            else:
                sys.modules['OlivaDiceOdyssey'] = original_module

    def test_market_install_total_100mb_limit_without_other_caps(self):
        self.assertEqual(deck_management.MAX_DECK_BYTES, 100 * 1024 * 1024)
        self.assertEqual(deck_management.MAX_MARKET_TOTAL_BYTES, 100 * 1024 * 1024)
        self.assertEqual(chance_custom.MAX_PACKAGE_BYTES, 100 * 1024 * 1024)

        # Bridge upload and chunked JSON request accept 100 MiB and reject 100 MiB + 1.
        limit = 100 * 1024 * 1024
        self.assertEqual(bridge.CHUNK_BYTES, 4 * 1024 * 1024)
        context = {'session': 'limit-check'}
        started_req = bridge.request_start({'size': limit}, context)
        self.assertEqual(started_req['chunkBytes'], 4 * 1024 * 1024)
        bridge.transfer_cancel({'transferId': started_req['transferId']}, context)
        with self.assertRaisesRegex(service.InvalidInput, '请求数据大小无效'):
            bridge.request_start({'size': limit + 1}, context)
        for path in (
            '/api/account/import?bot=bot-1&source=orig',
            '/api/deck-files/upload?bot=bot-1&kind=classic&name=big.json',
            '/api/chance-custom/packages/upload?bot=unity&revision=r1',
        ):
            started = bridge.upload_start({'path': path, 'name': 'pkg.bin', 'size': limit}, context)
            bridge.transfer_cancel({'transferId': started['transferId']}, context)
            with self.assertRaisesRegex(service.InvalidInput, '文件过大'):
                bridge.upload_start({'path': path, 'name': 'pkg.bin', 'size': limit + 1}, context)

        # Local upload allows >12 MiB up to 100 MiB and rejects exceeding MAX_DECK_BYTES.
        big_deck = b'{"A":["B"]}' + b' ' * (12 * 1024 * 1024 + 16)
        deck_management.install_file(FakeProc(), 'bot-1', 'classic', 'big.json', big_deck)
        deck_management.remove_file(FakeProc(), 'bot-1', 'classic', 'big.json')
        with patch.object(deck_management, 'MAX_DECK_BYTES', 20):
            with self.assertRaisesRegex(service.InvalidInput, '牌堆文件为空或超过'):
                deck_management.install_file(FakeProc(), 'bot-1', 'classic', 'too-big.json', b'{"A":["B"]}' + b' ' * 20)

        # CCPK import/export allows >10000 rules and >8 MiB within 100 MiB total.
        cc_module, _saved = self._install_fake_chance_custom()
        cc_proc = ChanceProc()
        many_rules = {
            f'k{i}': {'key': f'k{i}', 'division': '1', 'matchType': 'full', 'matchPlace': '3', 'priority': 0, 'value': 'v'}
            for i in range(10001)
        }
        cc_package = {
            'type': 'ccpk', 'dataVersion': 2,
            'info': {'name': '大回复包', 'author': '', 'version': '1', 'info': ''},
            'data': many_rules,
        }
        cc_stream = io.BytesIO()
        with zipfile.ZipFile(cc_stream, 'w', zipfile.ZIP_DEFLATED) as archive:
            archive.writestr('data.json', json.dumps(cc_package, ensure_ascii=False))
        cc_raw = cc_stream.getvalue()
        chance_custom.import_package(cc_proc, 'unity', 'large.ccpk', cc_raw, chance_custom.snapshot(cc_proc, 'unity')['revision'])
        self.assertGreater(len(cc_module.load.dictCustomData['data']['unity']), 10000)
        exported_cc, _exported_name = chance_custom.export_package(cc_proc, 'unity', {
            'info': {'name': '大回复包导出', 'author': '', 'version': '1', 'info': ''},
            'keys': list(many_rules),
        })
        self.assertGreater(len(exported_cc), 0)
        # Bridge download_start allows >8 MiB CCPK export up to 100 MiB.
        fake_big_ccpk = b'x' * (8 * 1024 * 1024 + 16)
        with patch.object(chance_custom, 'export_package', return_value=(fake_big_ccpk, 'big.ccpk')):
            started_dl = bridge.download_start(cc_proc, {'path': '/api/chance-custom/packages/export?bot=unity', 'data': {}}, context)
            self.assertEqual(started_dl['size'], len(fake_big_ccpk))
            bridge.transfer_cancel({'transferId': started_dl['transferId']}, context)
        with patch.object(chance_custom, 'MAX_PACKAGE_BYTES', 200):
            with self.assertRaisesRegex(service.InvalidInput, 'CCPK 文件为空或超过 100 MiB'):
                chance_custom.import_package(cc_proc, 'unity', 'large.ccpk', cc_raw)
        # Spoofed/oversized uncompressed data.json is caught by streaming read.
        tiny_over = io.BytesIO()
        with zipfile.ZipFile(tiny_over, 'w', zipfile.ZIP_DEFLATED) as archive:
            archive.writestr('data.json', json.dumps(cc_package, ensure_ascii=False))
        with patch.object(chance_custom, 'MAX_PACKAGE_BYTES', len(tiny_over.getvalue()) + 16):
            with self.assertRaisesRegex(service.InvalidInput, '解压后过大'):
                chance_custom.import_package(cc_proc, 'unity', 'bomb.ccpk', tiny_over.getvalue())

        many_files_zip = io.BytesIO()
        with zipfile.ZipFile(many_files_zip, 'w', zipfile.ZIP_DEFLATED) as archive:
            for idx in range(1050):
                archive.writestr(f'many/{idx:04d}.png', b'x')
        many_raw = many_files_zip.getvalue()

        def make_pack(name, payload):
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as archive:
                archive.writestr(name, payload)
            return buf.getvalue()

        split_packs = {f'https://example.test/p{i}.zip': make_pack(f'p{i}.png', bytes([i]) * 20) for i in range(1, 7)}
        split_packs['https://example.test/p1.zip'] = many_raw

        module = types.ModuleType('OlivaDiceOdyssey')
        module.webTool = types.SimpleNamespace(gExtiverseDeck={
            'classic': [{'name': 'BigPack', 'download_link': ['https://example.test/big.json'],
                         'resource_link': list(split_packs)}],
        })
        original_module = sys.modules.get('OlivaDiceOdyssey')
        original_download = deck_management._download
        original_cwd = os.getcwd()
        sys.modules['OlivaDiceOdyssey'] = module
        limits_seen = []

        def download(url, maximum):
            limits_seen.append((url, maximum))
            if url.endswith('.json'):
                return big_deck
            return split_packs[url]

        deck_management._download = download
        target = Path(self.temp_dir.name) / 'bot-1/extend/deckclassic/BigPack.json'

        def reload_deck():
            if target.is_file():
                self.fake.drawCardData.dictDeckIndex['bot-1']['BigPack'] = list(json.loads(target.read_text(encoding='utf-8')))
            else:
                self.fake.drawCardData.dictDeckIndex['bot-1'].pop('BigPack', None)

        self.fake.drawCard.reloadDeck = reload_deck

        class OdysseyProc(FakeProc):
            def get_plugin_list(self):
                return super().get_plugin_list() + ['OlivaDiceOdyssey']

        try:
            os.chdir(self.temp_dir.name)
            # Market install allows >12 MiB deck, >5 split resource packs, and >1000 entries within 100 MiB total.
            deck_management.market_install(OdysseyProc(), 'bot-1', 'classic', 'BigPack')
            self.assertEqual(limits_seen[0], ('https://example.test/big.json', deck_management.MAX_MARKET_TOTAL_BYTES))
            self.assertEqual(limits_seen[1], ('https://example.test/p1.zip', deck_management.MAX_MARKET_TOTAL_BYTES))
            self.assertEqual(len(limits_seen), 7)
            self.assertTrue((Path('data') / 'many/1049.png').is_file())
            self.assertTrue((Path('data') / 'p6.png').is_file())

            # Exceeding total budget (compressed or uncompressed) fails cleanly without installing the deck.
            target.unlink()
            with patch.object(deck_management, 'MAX_MARKET_TOTAL_BYTES', 200):
                module.webTool.gExtiverseDeck['classic'][0]['resource_link'] = ['https://example.test/over.zip']
                over_zip = make_pack('over.png', b'z' * 250)
                deck_management._download = lambda url, _max: over_zip if url.endswith('.zip') else b'{"A":["B"]}'
                with self.assertRaisesRegex(service.InvalidInput, '总大小超过'):
                    deck_management.market_install(OdysseyProc(), 'bot-1', 'classic', 'BigPack')
                self.assertFalse(target.exists())

                # Deck + resource combined over total limit also fails without installing the deck.
                deck_and_res_zip = make_pack('small.png', b'z' * 120)
                big_json = b'{"A":["B"]}' + b' ' * 100
                deck_management._download = lambda url, _max: deck_and_res_zip if url.endswith('.zip') else big_json
                with self.assertRaisesRegex(service.InvalidInput, '总大小超过'):
                    deck_management.market_install(OdysseyProc(), 'bot-1', 'classic', 'BigPack')
                self.assertFalse(target.exists())
        finally:
            os.chdir(original_cwd)
            deck_management._download = original_download
            if original_module is None:
                del sys.modules['OlivaDiceOdyssey']
            else:
                sys.modules['OlivaDiceOdyssey'] = original_module

    def test_account_archive_round_trip(self):
        module = types.ModuleType('OlivaDiceMaster')
        def export(_bot, _proc, path):
            with zipfile.ZipFile(path, 'w') as archive:
                archive.writestr('console/switch.json', '{}')
            return True, 'exported'
        imported = []
        def import_archive(path, bot, _proc, sourceBotHash):
            with zipfile.ZipFile(path) as archive:
                imported.append((bot, sourceBotHash, archive.read('console/switch.json')))
            return True, 'imported', sourceBotHash
        module.accountManager = types.SimpleNamespace(exportAccountData=export, importAccountDataFromZip=import_archive)
        previous = sys.modules.get('OlivaDiceMaster')
        sys.modules['OlivaDiceMaster'] = module
        try:
            raw = gui_parity.account_export(FakeProc(), 'bot-1')
            self.assertEqual(gui_parity.account_import(FakeProc(), 'bot-1', 'original', raw), 'imported')
            self.assertEqual(imported, [('bot-1', 'original', b'{}')])

            context = {'session': 'session-download'}
            started = bridge.download_start(
                FakeProc(), {'path': '/api/account/export?bot=bot-1'}, context)
            downloaded = bytearray()
            offset = 0
            while offset < started['size']:
                chunk = bridge.download_chunk(
                    {'transferId': started['transferId'], 'offset': offset}, context)
                decoded = base64.b64decode(chunk['data'])
                downloaded.extend(decoded)
                offset += len(decoded)
            self.assertEqual(bytes(downloaded), raw)
        finally:
            if previous is None:
                del sys.modules['OlivaDiceMaster']
            else:
                sys.modules['OlivaDiceMaster'] = previous

    def test_relations_survive_disabled_accounts(self):
        relations_state = {'master-offline': ['bot-1', 'slave-offline']}
        unlink_calls = []
        module = types.ModuleType('OlivaDiceMaster')
        module.accountManager = types.SimpleNamespace(
            linkAccount=lambda *_args: (False, 'unused'),
            unlinkAccount=lambda slave, master, bots: (
                unlink_calls.append((slave, master, bots)) or (
                    (True, 'unlinked') if slave in relations_state or any(slave in slaves for slaves in relations_state.values())
                    else (False, '账号 {} 未建立主从关系'.format(slave)))),
        )
        previous = sys.modules.get('OlivaDiceMaster')
        sys.modules['OlivaDiceMaster'] = module
        self.fake.console.getAllAccountRelations = lambda: relations_state
        try:
            result = service.relations(FakeProc())
            self.assertEqual(result['relations'], [
                {'master': 'master-offline', 'slave': 'bot-1',
                 'masterOnline': False, 'slaveOnline': True},
                {'master': 'master-offline', 'slave': 'slave-offline',
                 'masterOnline': False, 'slaveOnline': False},
            ])
            # An offline slave can still be unlinked: no bot list is passed on purpose.
            changed = service.change_relation(FakeProc(), 'unlink', 'slave-offline')
            self.assertEqual(unlink_calls, [('slave-offline', None, None)])
            self.assertEqual(changed['relations'], result['relations'])
            with self.assertRaises(service.InvalidInput):
                service.change_relation(FakeProc(), 'unlink', 'ghost')
        finally:
            if previous is None:
                del sys.modules['OlivaDiceMaster']
            else:
                sys.modules['OlivaDiceMaster'] = previous

    def test_bridge_routes_reads_and_writes(self):
        proc = FakeProc()
        accounts = bridge.request(proc, {'method': 'GET', 'path': '/api/accounts'})
        self.assertEqual(accounts['version'], bridge.plugin_version())
        self.assertEqual(accounts['accounts'][1]['hash'], 'bot-1')
        summary = bridge.request(proc, {'method': 'GET', 'path': '/api/summary?bot=bot-1'})
        expected_global = {
            'settings': len(service.switches(proc, 'unity')),
            'enabled': True,
            'censorAvailable': False,
            'censors': 0,
            'chanceAvailable': False,
            'chanceRules': 0,
            'backupAvailable': True,
            'backupEnabled': True,
            'backupPassDay': 1,
        }
        self.assertEqual(summary, {
            'settings': len(service.switches(proc, 'bot-1')),
            'enabled': True,
            'replies': len(service.replies(proc, 'bot-1')),
            'docs': len(service.help_docs(proc, 'bot-1')),
            'decks': service.deck_group_count(proc, 'bot-1'),
            'censorAvailable': False,
            'censors': 0,
            'chanceAvailable': False,
            'chanceRules': 0,
            'global': expected_global,
            'masterCommand': '.master test-key',
        })
        self.fake.console.dictBackupConfig['unity']['isBackup'] = 1
        self.assertFalse(bridge.request(proc, {'method': 'GET', 'path': '/api/summary?bot=bot-1'})['global']['backupEnabled'])
        self.fake.console.dictBackupConfig['unity']['isBackup'] = 0
        gui_mod = types.ModuleType('OlivaDiceNativeGUI')
        gui_mod.load = types.SimpleNamespace(onlineAPICount='2320')
        with patch.dict(sys.modules, {'OlivaDiceNativeGUI': gui_mod}):
            self.assertEqual(bridge.request(proc, {'method': 'GET', 'path': '/api/online-status'}), {'online': '2320'})
        unity_summary = bridge.request(proc, {'method': 'GET', 'path': '/api/summary?bot=unity'})
        self.assertEqual(unity_summary, {
            'settings': 0,
            'enabled': False,
            'replies': 0,
            'docs': 0,
            'decks': 0,
            'censorAvailable': False,
            'censors': 0,
            'chanceAvailable': False,
            'chanceRules': 0,
            'global': expected_global,
            'masterCommand': '.master test-key',
        })
        with patch.object(service, '_help_defaults', side_effect=AssertionError('should not scan help defaults')):
            self.assertEqual(service.dashboard_summary(proc, 'bot-1')['docs'], 1)
        with self.assertRaises(service.InvalidInput):
            bridge.request(proc, {'method': 'GET', 'path': '/api/summary?bot=unknown-bot'})
        replies = bridge.request(proc, {'method': 'GET', 'path': '/api/replies?bot=bot-1'})
        self.assertEqual(set(replies), {'replies', 'reply_tools'})
        self.assertEqual(replies['replies'], service.replies(proc, 'bot-1'))
        self.assertEqual(len(replies['reply_tools']), 6)
        result = bridge.request(proc, {'method': 'POST', 'path': '/api/switches',
                                      'data': {'bot': 'bot-1', 'key': 'globalEnable', 'value': 0}})
        self.assertEqual(result, {'value': 0})
        self.assertEqual(self.fake.console.dictConsoleSwitch['bot-1']['globalEnable'], 0)
        with self.assertRaises(service.InvalidInput):
            bridge.request(proc, {'method': 'GET', 'path': 'https://evil.example/api/accounts'})
        with self.assertRaises(service.InvalidInput):
            bridge.request(proc, {'method': 'GET', 'path': '/api/server-config'})

    def test_paginated_lightweight_list_and_item_routes(self):
        proc = FakeProc()
        # Help list + item + create duplicate protection + help_defaults dir cache
        help_dir = Path(self.temp_dir.name) / 'unity' / 'extend' / 'helpdoc'
        help_dir.mkdir(parents=True, exist_ok=True)
        (help_dir / 'ext.json').write_text(
            json.dumps({'helpdoc': {'扩展词': '默认扩展说明'}}, ensure_ascii=False),
            encoding='utf-8',
        )
        self.fake.helpDocData.dictHelpDoc['bot-1'].update({
            '扩展词': '默认扩展说明',
            '自建词': '自建内容',
        })
        self.fake.helpDocData.dictHelpDocDefault['bot-1']['自建词'] = '自建内容'
        listed = bridge.request(proc, {'method': 'GET', 'path': '/api/help/list?bot=bot-1&page=2&pageSize=2'})
        self.assertEqual(listed['total'], 3)
        self.assertEqual(listed['shown'], 3)
        self.assertEqual(listed['page'], 2)
        self.assertEqual(listed['pageCount'], 2)
        self.assertTrue(listed['truncated'])
        self.assertEqual(len(listed['items']), 1)
        self.assertNotIn('value', listed['items'][0])
        self.assertEqual(listed['selectedItem']['key'], listed['items'][0]['key'])
        fetched = bridge.request(proc, {'method': 'GET', 'path': '/api/help/item?bot=bot-1&key=%E8%87%AA%E5%BB%BA%E8%AF%8D'})
        self.assertEqual(fetched['doc']['value'], '自建内容')
        with self.assertRaisesRegex(service.InvalidInput, '已存在'):
            bridge.request(proc, {'method': 'POST', 'path': '/api/help',
                                  'data': {'bot': 'bot-1', 'key': '自建词', 'value': '重复', 'create': True}})

        # Replies list + item + locate without full registry snapshot
        self.fake.msgCustom.dictStrCustomDict['bot-1'].update({'strA': '甲', 'strB': '乙', 'strC': '丙'})
        with patch.object(service.reply_fields.REGISTRY, 'snapshot',
                          side_effect=AssertionError('reply_list should not deep-copy full registry')):
            rlist = bridge.request(
                proc,
                {'method': 'GET', 'path': '/api/replies/list?bot=bot-1&pageSize=2&selected=strC&locate=1'},
            )
            self.assertEqual(rlist['total'], 4)
            self.assertEqual(rlist['page'], 2)
            self.assertEqual(rlist['pageCount'], 2)
            self.assertEqual(rlist['selectedItem']['key'], 'strC')
            self.assertNotIn('field_metadata', rlist['items'][0])
            ritem = bridge.request(proc, {'method': 'GET', 'path': '/api/replies/item?bot=bot-1&key=strHello'})
            self.assertEqual(ritem['item']['value'], '你好')

        # Censor list + file + compact mutation
        censor_words = {'unity': [f'词{i:03d}' for i in range(15)], 'bot-1': []}
        censor_files = [{'name': 'lib.txt', 'lines': [f'行{i}' for i in range(10)], 'count': 10}]
        self.fake.censorAPI = types.SimpleNamespace(
            getCensorSnapshot=lambda bot: {
                'config': list(censor_words.get(bot, [])),
                'fromFiles': ['行0'],
                'files': censor_files,
            },
            getConfigList=lambda bot: list(censor_words.get(bot, [])),
            setConfigList=lambda bot, items: censor_words.__setitem__(bot, list(items)),
            rebuildCensorByHash=lambda bot: None,
            normalizeCensorWord=lambda value: value.strip() if isinstance(value, str) and value.strip() else None,
            normalizeCensorWordList=lambda values: [v.strip() for v in values if isinstance(v, str) and v.strip()],
            summarizeCensorAdds=lambda current, raw: {
                'total': len(raw), 'success': len(raw), 'failed': 0,
                'accepted': list(raw), 'failures': [],
            },
        )
        clist = bridge.request(proc, {'method': 'GET', 'path': '/api/censor/list?bot=unity&page=2&pageSize=5'})
        self.assertEqual(clist['count'], 15)
        self.assertEqual(clist['pageCount'], 3)
        self.assertEqual(len(clist['words']), 5)
        self.assertEqual(clist['fileSummaries'], [{'name': 'lib.txt', 'count': 10}])
        cfile = bridge.request(proc, {'method': 'GET', 'path': '/api/censor/file?bot=unity&name=lib.txt&page=2&pageSize=3'})
        self.assertEqual(cfile['lines'], ['行3', '行4', '行5'])
        self.assertEqual(cfile['page'], 2)
        self.assertEqual(cfile['pageCount'], 4)
        self.assertTrue(cfile['truncated'])
        added = bridge.request(proc, {'method': 'POST', 'path': '/api/censor',
                                      'data': {'bot': 'unity', 'action': 'add', 'words': ['新词'],
                                               'compact': True, 'page': 1, 'pageSize': 5}})
        self.assertEqual(added['value']['count'], 16)
        self.assertEqual(len(added['value']['words']), 5)
        self.assertEqual(added['value']['report']['success'], 1)
        with self.assertRaisesRegex(service.InvalidInput, '刷新'):
            bridge.request(proc, {'method': 'POST', 'path': '/api/censor',
                                  'data': {'bot': 'unity', 'action': 'clear', 'revision': clist['revision']}})
        self.assertIn('新词', service.export_censors(proc, 'unity'))

        # ChanceCustom list + rule + rule-keys
        chance = types.ModuleType('ChanceCustom')
        chance.main = types.SimpleNamespace(version='0.2.26')
        chance.load = types.SimpleNamespace(
            dictCustomData={
                'dataVersion': 2,
                'data': {'unity': {
                    '规则甲': {'key': '规则甲', 'division': '1', 'matchType': 'full', 'matchPlace': '3', 'priority': 10, 'value': '甲内容'},
                    '规则乙': {'key': '规则乙', 'division': '1', 'matchType': 'contain', 'matchPlace': '1', 'priority': 5, 'value': '乙内容'},
                    '规则丙': {'key': '规则丙', 'division': '1', 'matchType': 'reg', 'matchPlace': '2', 'priority': 1, 'value': '丙内容'},
                }},
                'defaultVar': {'unity': {}},
                'ccpkList': {'unity': {}},
            },
            saveCustomData=lambda: None,
        )
        previous_chance = sys.modules.get('ChanceCustom')
        sys.modules['ChanceCustom'] = chance
        try:
            cc_proc = FakeProc()
            cc_proc.get_plugin_list = lambda: ['OlivaDiceCore', 'ChanceCustom']
            cc_list = bridge.request(
                cc_proc,
                {'method': 'GET', 'path': '/api/chance-custom/list?bot=unity&pageSize=2&selected=%E8%A7%84%E5%88%99%E4%B8%99&locate=1'},
            )
            self.assertEqual(cc_list['totalRules'], 3)
            self.assertEqual(cc_list['page'], 2)
            self.assertEqual(cc_list['selectedRule']['value'], '丙内容')
            self.assertNotIn('value', cc_list['rules'][0])
            cc_rule = bridge.request(
                cc_proc,
                {'method': 'GET', 'path': '/api/chance-custom/rule?bot=unity&key=%E8%A7%84%E5%88%99%E7%94%B2'},
            )
            self.assertEqual(cc_rule['rule']['value'], '甲内容')
            cc_keys = bridge.request(
                cc_proc,
                {'method': 'GET', 'path': '/api/chance-custom/rule-keys?bot=unity&q=%E4%B9%99'},
            )
            self.assertEqual(cc_keys['rules'], [{'key': '规则乙', 'matchType': 'contain'}])
        finally:
            if previous_chance is None:
                sys.modules.pop('ChanceCustom', None)
            else:
                sys.modules['ChanceCustom'] = previous_chance

        # Deck market paginated list
        odyssey = types.ModuleType('OlivaDiceOdyssey')
        odyssey.webTool = types.SimpleNamespace(gExtiverseDeck={
            'classic': [
                {'name': f'牌堆{i:02d}', 'author': 'A', 'version': '1.0', 'desc': f'说明{i}'}
                for i in range(5)
            ],
        })
        odyssey.cnmodsData = types.SimpleNamespace(strExtiverseDeckMain='https://example.test/decks.json')
        previous_odyssey = sys.modules.get('OlivaDiceOdyssey')
        sys.modules['OlivaDiceOdyssey'] = odyssey
        try:
            od_proc = FakeProc()
            od_proc.get_plugin_list = lambda: ['OlivaDiceCore', 'OlivaDiceOdyssey']
            with patch.dict(sys.modules, {'requests': None}):
                mlist = bridge.request(
                    od_proc,
                    {'method': 'GET', 'path': '/api/deck-market/list?page=2&pageSize=2'},
                )
            self.assertTrue(mlist['available'])
            self.assertEqual(mlist['total'], 5)
            self.assertEqual(mlist['page'], 2)
            self.assertEqual(mlist['pageCount'], 3)
            self.assertEqual([item['name'] for item in mlist['decks']], ['牌堆02', '牌堆03'])
        finally:
            if previous_odyssey is None:
                sys.modules.pop('OlivaDiceOdyssey', None)
            else:
                sys.modules['OlivaDiceOdyssey'] = previous_odyssey

    def test_chunked_request_and_deck_upload(self):
        context = {'session': 'session-1'}
        raw_request = json.dumps({
            'method': 'POST', 'path': '/api/switches',
            'data': {'bot': 'bot-1', 'key': 'extensionMode', 'value': 9},
        }).encode()
        started = bridge.request_start({'size': len(raw_request)}, context)
        bridge.request_chunk({'transferId': started['transferId'], 'offset': 0,
                              'data': base64.b64encode(raw_request).decode()}, context)
        self.assertEqual(bridge.request_finish(FakeProc(), {'transferId': started['transferId']}, context),
                         {'value': 9})

        raw_deck = b'{"Bridge":["works"]}'
        started = bridge.upload_start({
            'path': '/api/deck-files/upload?bot=bot-1&kind=classic&name=bridge.json',
            'name': 'bridge.json', 'size': len(raw_deck),
        }, context)
        bridge.upload_chunk({'transferId': started['transferId'], 'offset': 0,
                             'data': base64.b64encode(raw_deck).decode()}, context)
        bridge.upload_finish(FakeProc(), {'transferId': started['transferId']}, context)
        self.assertEqual((Path(self.temp_dir.name) / 'bot-1/extend/deckclassic/bridge.json').read_bytes(), raw_deck)
        with self.assertRaises(service.InvalidInput):
            bridge.upload_chunk({'transferId': started['transferId'], 'offset': 0, 'data': ''}, context)

    def test_frontend_bundle_is_registered_for_olivos(self):
        app = json.loads((Path(__file__).parents[1] / 'OlivaDiceWebUI/app.json').read_text(encoding='utf-8'))
        self.assertEqual(app['webui_config'][0]['path'], 'webui/olivadice.html')
        page = Path(__file__).parents[1] / 'OlivaDiceWebUI/webui/olivadice.html'
        html = page.read_text(encoding='utf-8')
        self.assertIn('id="root"', html)
        self.assertIn('name="color-scheme" content="light dark"', html)
        self.assertIn('color-scheme:light dark', html)
        self.assertIn('prefers-color-scheme: dark', html)
        self.assertIn('<script type="module">', html)
        self.assertIn('<style>', html)
        self.assertNotIn('src="./assets/', html)
        self.assertNotIn('href="./assets/', html)
        self.assertIn('aria-modal', html)
        self.assertIn('reply-highlight', html)
        self.assertIn('rv-var', html)
        self.assertIn('rv-d1', html)
        self.assertIn('cc-open', html)
        frontend = Path(__file__).parents[1] / 'frontend/src/olivadice'
        self.assertFalse(any('window.confirm(' in source.read_text(encoding='utf-8')
                             for source in frontend.rglob('*.tsx')))
        self.assertEqual([path.name for path in page.parent.iterdir()], ['olivadice.html'])


if __name__ == '__main__':
    unittest.main()
