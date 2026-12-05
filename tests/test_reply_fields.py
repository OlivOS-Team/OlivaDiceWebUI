import copy
import importlib.util
import json
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import OlivaDiceWebUI as official
import OlivaDiceWebUIStandalone as standalone
from OlivaDiceWebUI import reply_fields, service


def declaration(name='角色', capabilities=None):
    return {'note': '第三方命令回复', 'fields': {
        name: {'label': '角色名称', 'description': '插件明确传入的角色名称'},
    }, 'capabilities': capabilities if capabilities is not None else ['message_output']}


class ReplyFieldTest(unittest.TestCase):
    def setUp(self):
        self.registry = reply_fields.ReplyFieldRegistry()

    def test_catalog_covers_six_modules_with_independent_fields(self):
        data = json.loads((ROOT / 'OlivaDiceWebUI' / 'reply_fields.json').read_text(encoding='utf-8'))
        self.assertEqual(data['schema'], 1)
        self.assertEqual({owner: len(replies) for owner, replies in data['modules'].items()}, {
            'OlivaDiceCore': 343, 'OlivaDiceJoy': 4, 'OlivaDiceMaster': 51,
            'OlivaDiceLogger': 77, 'OlivaDiceOdyssey': 26, 'OlivaStoryCore': 5,
        })
        for owner, replies in data['modules'].items():
            for key, entry in replies.items():
                with self.subTest(owner=owner, key=key):
                    self.assertNotIn('groups', entry)
                    self.assertIsInstance(entry['fields'], dict)
                    self.assertLessEqual(len(entry.get('description', '')), 20)
                    for name, field in entry['fields'].items():
                        self.assertTrue(name)
                        self.assertRegex(field['label'], '[\u3400-\u9fff]')
                        self.assertRegex(field['description'], '[\u3400-\u9fff]')
                        self.assertLessEqual(len(field['description']), 20)
        self.assertFalse(reply_fields._BUILTIN_FAILED)
        self.assertEqual(len(self.registry.snapshot(data['modules'])), 506)

    def test_names_and_local_dictionary_fields_are_not_inherited(self):
        entries = self.registry.snapshot(['OlivaDiceCore'])
        fields = lambda key: {field['name']: field for field in entries[key]['metadata']['fields']}
        self.assertEqual(fields('strRoll')['tName']['description'], '人物卡名称；若无人物卡，则为用户名称')
        self.assertIn('tUserName', fields('strRoll'))
        for key in ('strHello', 'strBotAddFriendNotice', 'strBotAddGroupNotice', 'strCensorReplace'):
            self.assertNotIn('tName', fields(key))
            self.assertNotIn('tUserName', fields(key))
        self.assertEqual(set(fields('strHelpDocNotFound')), {'tUserName'})
        self.assertEqual(fields('strHelpDocNotFound')['tUserName']['description'], '查询帮助的发送者昵称')
        self.assertEqual(set(fields('strTeamMemberFormat')), {'tPcName', 'tUserName'})
        self.assertEqual(set(fields('strMHEffect')), {'tOriginalLoss', 'tActualLoss'})
        self.assertTrue({'tOldValue', 'tNewValue'} <= set(fields('strTeamSkillUpdateResultFormat')))
        self.assertIn('tSanLossExpr', fields('strTeamSCMemberFormat'))
        self.assertIn('tRollDetail', fields('strTeamRollMemberFormat'))
        self.assertIn('tRollReason', fields('strPcSkillCheckWithReason'))
        self.assertEqual(fields('strPcSetMapValueError'), {})

    def test_configuration_replace_and_format_capabilities(self):
        entries = self.registry.snapshot(reply_fields._OFFICIAL_OWNERS)
        meta = lambda key: entries[key]['metadata']
        for key in ('strBotName', 'strOdysseyKOOKPlayGameID', 'strReject'):
            self.assertEqual(meta(key)['capabilities'], [])
            self.assertEqual(meta(key)['fields'], [])
        self.assertNotIn('core_format', meta('strLoggerStatUserFormat')['capabilities'])
        self.assertEqual({f['name'] for f in meta('strLoggerStatUserFormat')['fields']},
                         {'tUserName', 'tUserStatData'})
        self.assertNotIn('core_format', meta('strOdysseyCnmodsGetMultiMatch')['capabilities'])
        self.assertNotIn('message_split', meta('strOdysseyCnmodsGetMultiMatch')['capabilities'])
        for key in ('strOdysseyCnmodsFindNotFound', 'strOdysseyCnmodsGetRangeError',
                    'strMasterGroupClearUnit'):
            self.assertEqual(meta(key)['capabilities'], ['message_output'])
        self.assertEqual({field['name'] for field in meta('strMasterGroupClearUnit')['fields']},
                         {'tName', 'tId', 'tResult'})
        for key in ('strOdysseyCnmodsFindError', 'strOdysseyCnmodsFindErrorRetry',
                    'strOdysseyCnmodsFindOnlyNumber', 'strOdysseyCnmodsGetCacheNotFound',
                    'strOdysseyCnmodsGetSearchNotFound', 'strOdysseyCnmodsGetSearchError'):
            self.assertEqual(meta(key)['fields'], [])
            self.assertEqual(meta(key)['capabilities'], ['message_output', 'message_split'])
        self.assertEqual({f['name'] for f in meta('strOdysseyCnmodsGetMultiMatch')['fields']},
                         {'tCount', 'tCnmodsResult'})
        self.assertEqual(meta('strOdysseyRulesSplit')['capabilities'], ['core_format'])
        self.assertTrue({'message_output', 'message_split'} <= set(meta('strRoll')['capabilities']))

    def test_registration_replaces_owner_and_isolates_values(self):
        data = {'strThird': declaration()}
        self.registry.register('ThirdPlugin', data)
        data['strThird']['fields']['角色']['label'] = '不应泄漏'
        snapshot = self.registry.snapshot(['ThirdPlugin'])
        self.assertEqual(snapshot['strThird']['metadata']['fields'][0]['label'], '角色名称')
        snapshot['strThird']['metadata']['fields'].clear()
        self.assertEqual(len(self.registry.snapshot(['ThirdPlugin'])['strThird']['metadata']['fields']), 1)
        self.assertNotIn('strThird', self.registry.snapshot([]))
        self.registry.register('ThirdPlugin', {'strReplacement': declaration('user_name', [])})
        self.assertEqual(set(self.registry.snapshot(['ThirdPlugin'])), {'strReplacement'})
        self.assertEqual(self.registry.snapshot(['ThirdPlugin'])['strReplacement']['metadata']['capabilities'], [])
        self.registry.register('ThirdPlugin', {'strDefaultCaps': {
            'note': '省略能力时默认全部开启',
            'fields': {'user_name': {'label': '用户名', 'description': '用户昵称'}},
        }})
        self.assertEqual(
            self.registry.snapshot(['ThirdPlugin'])['strDefaultCaps']['metadata']['capabilities'],
            list(reply_fields.DEFAULT_CAPABILITIES),
        )
        self.registry.register('ThirdPlugin', {})
        self.assertEqual(self.registry.snapshot(['ThirdPlugin']), {})

    def test_invalid_registration_and_conflicts_are_atomic(self):
        self.registry.register('FirstPlugin', {'strFirst': declaration()})
        self.registry.register('SecondPlugin', {'strSecond': declaration()})
        bad_entries = [None, [], {'note': '用途', 'fields': [], 'capabilities': []},
                       declaration(capabilities='core_format'), declaration(capabilities=[None]),
                       declaration(capabilities=['not_supported']), declaration('{invalid}')]
        for value in bad_entries:
            with self.subTest(value=value):
                with self.assertRaises(TypeError):
                    self.registry.register('FirstPlugin', {'strNew': declaration(), 'strBad': value})
                self.assertEqual(set(self.registry.snapshot(['FirstPlugin'])), {'strFirst'})
        for owner, key in [('FirstPlugin', 'strRoll'), ('FirstPlugin', 'strSecond'),
                           ('OlivaDiceCore', 'strNovel')]:
            with self.assertRaises(ValueError):
                self.registry.register(owner, {key: declaration()})
        self.assertEqual(set(self.registry.snapshot(['FirstPlugin'])), {'strFirst'})
        with self.assertRaises(TypeError):
            self.registry.register(None, {})

    def test_plain_text_descriptions_are_never_executed(self):
        entry = declaration('user_name')
        entry['fields']['user_name']['description'] = '<script>never_execute()</script>'
        self.registry.register('TextPlugin', {'strText': entry})
        field = self.registry.snapshot(['TextPlugin'])['strText']['metadata']['fields'][0]
        self.assertEqual(field['description'], '<script>never_execute()</script>')
        with self.assertRaises(TypeError):
            self.registry.register('TextPlugin', {'strText': {'note': '用途', 'fields': {},
                                                            'capabilities': [], 'callback': lambda: None}})

    def test_editions_export_independent_version_one_registries(self):
        self.assertEqual(official.REPLY_FIELD_API_VERSION, 1)
        self.assertEqual(standalone.REPLY_FIELD_API_VERSION, 1)
        official.register_reply_fields('EditionTestPlugin', {'strEditionTest': declaration('official_name')})
        self.addCleanup(official.register_reply_fields, 'EditionTestPlugin', {})
        standalone.register_reply_fields('EditionTestPlugin', {'strEditionTest': declaration('standalone_name')})
        self.addCleanup(standalone.register_reply_fields, 'EditionTestPlugin', {})
        first = reply_fields.REGISTRY.snapshot(['EditionTestPlugin'])
        second = standalone._REPLY_FIELD_REGISTRY.snapshot(['EditionTestPlugin'])
        self.assertEqual(first['strEditionTest']['metadata']['fields'][0]['name'], 'official_name')
        self.assertEqual(second['strEditionTest']['metadata']['fields'][0]['name'], 'standalone_name')

    def test_tools_have_one_semantics_and_utf16_image_selection(self):
        tools = reply_fields.reply_tools()
        self.assertEqual(len(tools), 6)
        self.assertEqual(len({tool['id'] for tool in tools}), 6)
        by_id = {tool['id']: tool for tool in tools}
        self.assertEqual(by_id['random']['text'], '|')
        self.assertEqual(by_id['newline']['text'], r'{\n}')
        self.assertEqual(by_id['tab']['text'], r'{\t}')
        self.assertEqual(by_id['literal_pipe']['text'], '{OR}')
        self.assertEqual(set(by_id['split']['requires']), {'message_output', 'message_split'})
        image = by_id['image']
        self.assertEqual(image['text'], '[CQ:image,file=图片名.png]')
        self.assertEqual(image['requires'], ['message_output'])
        selection = image['selection']
        encoded = image['text'].encode('utf-16-le')
        self.assertEqual(encoded[selection['start'] * 2:selection['end'] * 2].decode('utf-16-le'), '图片名.png')
        self.assertIn('data/images/', image['description'])
        self.assertIn('子文件夹', image['description'])
        self.assertIn('file=表情/开心.png', image['description'])
        for tool in tools:
            if tool['id'] != 'image':
                self.assertLessEqual(len(tool['description']), 20)
        self.assertEqual(reply_fields.undeclared_metadata()['capabilities'], list(reply_fields.DEFAULT_CAPABILITIES))
        self.assertLessEqual(len(reply_fields.undeclared_metadata()['description']), 20)
        tools[0]['requires'].clear()
        self.assertEqual(reply_fields.reply_tools()[0]['requires'], ['core_format'])

    def test_import_time_load_survives_resource_cleanup_and_failure_is_safe(self):
        spec = importlib.util.spec_from_file_location('_reply_fields_resource_test',
                                                     ROOT / 'OlivaDiceWebUI' / 'reply_fields.py')
        loaded = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(loaded)
        with patch.object(Path, 'read_text', side_effect=FileNotFoundError):
            self.assertIn('strRoll', loaded.REGISTRY.snapshot(['OlivaDiceCore']))
            failed = importlib.util.module_from_spec(spec)
            with self.assertLogs('_reply_fields_resource_test', level='WARNING'):
                spec.loader.exec_module(failed)
        self.assertFalse(failed.undeclared_metadata()['declared'])
        self.assertEqual(failed.REGISTRY.snapshot(['OlivaDiceCore']), {})
        with self.assertRaises(ValueError):
            failed.REGISTRY.register('ThirdPlugin', {'strRoll': declaration()})

    def test_service_metadata_does_not_change_reply_persistence(self):
        current = {'strThird': '{user_name}', 'strUnknown': '{unverified}'}
        saved = []
        core = types.SimpleNamespace(
            msgCustom=types.SimpleNamespace(dictStrCustomDict={'bot': current}, dictStrCustomUpdateDict={'bot': {}}),
            msgCustomManager=types.SimpleNamespace(saveMsgCustomByBotHash=lambda bot: saved.append(bot)),
        )
        proc = types.SimpleNamespace(Proc_data={'bot_info_dict': {'bot': object()}},
                                     get_plugin_list=lambda: ['ThirdPlugin'])
        self.registry.register('ThirdPlugin', {'strThird': declaration('user_name')})
        from OlivaDiceWebUI import gui_parity
        with patch.object(service, '_core', return_value=core), patch.object(gui_parity, '_reply_defaults', return_value={}):
            snapshot = service.replies(proc, 'bot', reply_registry=self.registry)
            self.assertIsInstance(snapshot, list)
            self.assertEqual(snapshot[0]['note'], '第三方命令回复')
            self.assertTrue(snapshot[0]['field_metadata']['declared'])
            self.assertFalse(snapshot[1]['field_metadata']['declared'])
            value = '汉字😀\\路径\n子目录/[CQ:image,file=reply/表情/开心.png]'
            service.set_reply(proc, 'bot', 'strThird', value)
            self.assertEqual(current['strThird'], value)
            self.assertEqual(core.msgCustom.dictStrCustomUpdateDict['bot'], {'strThird': value})
            before = copy.deepcopy(current)
            with self.assertRaises(service.InvalidInput):
                service.set_reply(proc, 'bot', 'strThird', '字' * 20001)
            self.assertEqual(current, before)
            self.assertEqual(saved, ['bot'])


if __name__ == '__main__':
    unittest.main()
