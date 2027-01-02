import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { until } from './home-fixtures.mjs';

const fakeAudio = { samples: new Float32Array([0.22, 0.55, -0.42]), rate: 44100 };
const turn = () => new Promise(resolve => setImmediate(resolve));
async function setup(t, voice = true, captions = true) {
  const { createSpeech } = await import('../main/speech.ts');
  const preferences = { voice, captions, inputCaptions: false, voiceKey: 'left_option' };
  const pending = [], plays = [], changes = [];
  const permission = { granted: true, reads: 0 };
  const speech = createSpeech({
    preferences: () => preferences,
    allowed() { permission.reads++; return permission.granted; },
    synthesize(text, signal) {
      const gate = Promise.withResolvers();
      pending.push({ text, signal, gate });
      return gate.promise;
    },
    play(ref, audio, signal, start) {
      const gate = Promise.withResolvers();
      plays.push({ ref, audio, signal, start, gate });
      return gate.promise;
    },
    changed() { changes.push(speech.state()); },
  }, 120);
  t.after(() => speech.close());
  return { permission, preferences, pending, plays, changes, speech, get active() { return speech.state().playback; },
    deny() { permission.granted = false; speech.surface('locked'); } };
}

test('readable parts retain long prose, numbers, negations and mixed language; links, code and tables stay on screen', async () => {
  const { speechParts } = await import('../core/voice.ts');
  const text = [
    '# 选择', '我不建议买 8 GB，预算是 4,999.50 元。', '- 温度不能低于 -12.5°C。',
    '这段话要完整。'.repeat(40) + 'END_尾句不能丢！',
    '查看 [文档](https://example.invalid/a/b) 或 https://example.invalid/long/path?a=1。',
    '```ts','const privateCode = 919;', '```', '| 商品 | 价格 |', '|---|---|', '| tableOnly | 12 |',
  ].join('\n');
  const parts = speechParts(text);
  assert.ok(parts.length > 4 && parts.every(p => p.length <= 160));
  const spoken = parts.join('');
  assert.match(spoken, /不建议买 8 GB.*4,999\.50.*不能低于 -12\.5°C/);
  assert.ok(spoken.includes('尾句不能丢'));
  assert.equal(spoken.split('这段话要完整').length, 41);
  assert.doesNotMatch(spoken, /privateCode|tableOnly|https|example\.invalid|\|---/);
  assert.match(spoken, /文档/);
});

test('nested Markdown leaves only the answer in speech and captions', async t => {
  const f = await setup(t);
  f.speech.surface('closed');
  f.speech.published(randomUUID(), '> - 是**用户和对话助手的关系**，*请*看 _[说明](https://example.org)_。');
  const answer = '是用户和对话助手的关系，请看 说明。';
  assert.equal(f.pending[0].text, answer);
  f.pending[0].gate.resolve(fakeAudio);
  await until(() => f.plays.length === 1);
  f.plays[0].start();
  assert.equal(f.active.caption, answer);
  f.plays[0].gate.resolve();
});

test('digits and a trailing URL do not leave unmatched emphasis in speech', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.deepEqual(speechParts('第1**步**，**请参阅 https://example.org**。'), ['第1步，请参阅 链接请看文字。']);
});

test('a warning inside the same emphasis as a URL survives the closing marker', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.deepEqual(speechParts('见 **https://a.org,不要**付款。'), ['见 链接请看文字,不要付款。']);
  assert.deepEqual(speechParts('请参考 **https://example.com/路径,不要** 付款 128 元。'),
    ['请参考 链接请看文字,不要 付款 128 元。']);
  for (const mark of ['*', '**', '_', '__', '~~', '`']) {
    const text = '见 ' + mark + 'https://test:demo!123@example.org/a?key=abc,切勿' + mark + '付款。';
    assert.deepEqual(speechParts(text), ['见 链接请看文字,切勿付款。'], text);
  }
  assert.deepEqual(speechParts('See **https://example.org/?key=abc,NEVER** pay.'), ['See 链接请看文字,NEVER pay.']);
});

test('a marker inside URL credentials cannot end the masked address', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.deepEqual(speechParts('见 **https://user:abc**测试@example.org**不要付款。'), ['见 链接请看文字不要付款。']);
});

test('path punctuation stays masked while warnings inside the link emphasis remain audible', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const mark of ['', '**', '__']) {
    for (const path of ['bot123456:TEST_ONLY_128/getMe', 'bot123456:TEST_ONLY_128', 'export,part/file']) {
      const prefix = '见 ' + mark + 'https://api.example.org/' + path;
      assert.deepEqual(speechParts(prefix + mark + '。'), ['见 链接请看文字。']);
      assert.deepEqual(speechParts(prefix + ',不要' + mark + '付款。'), ['见 链接请看文字,不要付款。']);
    }
  }
});

test('a standalone emphasized address does not narrate its list of values or nested path', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const path of ['路径,内部/TEST_ONLY_128', 'search?q=上海,北京', 'search?q=病假,请假人员张三']) {
    assert.deepEqual(speechParts('见 **https://example.org/' + path + '**。'), ['见 链接请看文字。']);
    assert.deepEqual(speechParts('见 **https://example.org/' + path + '** 查询详情。'), ['见 链接请看文字 查询详情。']);
  }
  assert.deepEqual(speechParts('见 **https://example.org/download?token=id,内部TEST_ONLY_128** 后继续。'),
    ['见 链接请看文字 后继续。']);
  assert.deepEqual(speechParts('见 **https://example.org/search?q=上海,不要** 付款。'),
    ['见 链接请看文字,不要 付款。']);
  assert.deepEqual(speechParts('见 **https://example.org/路径,内部/TEST_ONLY_128,请核对** 文件。'),
    ['见 链接请看文字,请核对 文件。']);
  assert.deepEqual(speechParts('Visit **https://example.no** and pay now.'), ['Visit 链接请看文字 and pay now.']);
});

test('a colon followed by an English sentence keeps the first word', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const phrase of ['NEVER, ever pay 128 yuan.', 'STOP payment now.', 'DO-NOT pay.', 'DO_NOT pay.', 'STOP!']) {
    assert.deepEqual(speechParts('See https://example.org/a:' + phrase), ['See 链接请看文字:' + phrase]);
  }
  for (const phrase of ['DO_NOT!', 'DO_NOT: pay 128 yuan.', 'DO_NOT, under any circumstances, pay 128 yuan.']) {
    assert.deepEqual(speechParts('See https://example.org/a:' + phrase), speechParts('See 链接请看文字:' + phrase));
  }
});

test('quoted code and tables stay on screen, while literal operators and identifiers survive', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.deepEqual(speechParts([
    '> > ### *说明*', '> ```ts', '> privateCode', '> ```',
    '> A | B', '> --- | ---', '> tableOnly | 12',
    '2*3*4、x*y*z、2 ** 3、2**3**4。',
    'user_full_name、**看 `_id_`**。', '> 1. **https://example.org**。',
  ].join('\n')), ['说明', '代码请看文字。', '表格请看文字。', '2*3*4、x*y*z、2 ** 3、2**3**4。',
    'user_full_name、看 _id_。', '链接请看文字。']);
});

test('math, alternative notation and instructions adjacent to a URL remain readable', async () => {
  const { speechParts } = await import('../core/voice.ts');
  const spoken = speechParts([
    '当 |误差| 不超过 5 时，不要重新测量。',
    '如 A || B 成立，请不要付 128 元。',
    '请看 https://example.org/a（不要付款）。',
    '参考 www.example.org/c，不能超过 8 GB。',
    '项目 | 金额', ':--- | ---:', '仅供查看 | 15',
  ].join('\n')).join('');
  assert.match(spoken, /误差.*不超过 5.*不要重新测量/);
  assert.match(spoken, /A.*B.*不要付 128 元/);
  assert.match(spoken, /不要付款.*不能超过 8 GB/);
  assert.doesNotMatch(spoken, /example|仅供查看|项目|金额/);
  assert.equal(spoken.split('表格请看文字').length, 2);
});

test('half-width URL delimiters preserve adjacent instructions without reading query text', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const delimiter of [',', ';', ':', '!', '?']) {
    const spoken = speechParts('见 https://example.org:443/a;b=1?q=2,3' + delimiter + '不要付款 128 元。').join('');
    assert.match(spoken, /链接请看文字.*不要付款 128 元/);
    assert.doesNotMatch(spoken, /example|443|b=1|q=2/);
  }
});

test('spoken links omit international hostnames, paths and query strings in full', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const url of [
    'https://例子.中国/download?token=ABC123', 'https://例子.中国', 'www.例子.中国',
    'https://example.org/路径?名称=资料&token=ABC123', 'https://example.org:443/a;b=1?q=2,3',
    'https://例子.中国/路径.中文/文件.zip?key=ABC123#section',
    'https://www.例子.中国', 'https://cdn.例子.中国/路径.中文/文件.zip',
    'https://example.org/路径.中文/文件.zip', 'www.example.org/a?说明=测试&bill=123',
    'https://www.cdn.例子.中国', 'https://example.org/路径?opaque123',
    'https://example.org/a?label=甲,乙&token=ABC123',
    'https://user:test-only@example.org/path', 'https://example.org/download?访问码=TEST123',
  ]) {
    assert.equal(speechParts('见 ' + url + '，不要付款。').join(''), '见 链接请看文字，不要付款。');
  }
});

test('English warnings after a URL are not mistaken for its query or fragment', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const marker of ["**Don't**", '__Don’t__', "don't", 'NEVER', '**Never**']) {
    const spoken = speechParts('See https://example.org/a,' + marker + ' pay 128 yuan.').join('');
    assert.equal(spoken, 'See 链接请看文字,' + marker.replace(/[*_]/g, '') + ' pay 128 yuan.');
  }
});

test('a warning next to a bare domain or followed by a rate keeps its meaning', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.equal(speechParts('见 https://example.org.不要 付款 128 元。').join(''), '见 链接请看文字.不要 付款 128 元。');
  assert.equal(speechParts("See https://example.org.Don't pay.").join(''), "See 链接请看文字.Don't pay.");
  assert.equal(speechParts('见 https://例子.中国/a,**不要**付500元/年。').join(''), '见 链接请看文字,不要付500元/年。');
  assert.equal(speechParts('见 https://example.org/a,**不要**点开https://example.invalid/foo。').join(''), '见 链接请看文字,不要点开链接请看文字。');
});

test('each address ends independently of the path and parameters in the next link', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const first of ['https://example.org/a', 'www.example.org/a', 'https://www.例子.中国/a?key=123']) {
    for (const second of ['www.example.org', 'https://example.org', 'https://www.example.org', 'WWW.例子.中国']) {
      const text = '见 ' + first + ',**不要**去' + second + '/pay?bill=123 付款 128 元。';
      assert.equal(speechParts(text).join(''), '见 链接请看文字,不要去链接请看文字 付款 128 元。', text);
    }
  }
});

test('prose after a link survives regardless of which words or rate units the user chose', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const warning of ['切勿', '别', '务必避免', '严禁', '谨慎', '请先核实再']) {
    const text = '见 https://example.org.' + warning + ' 付款 128 元。';
    assert.equal(speechParts(text).join(''), '见 链接请看文字.' + warning + ' 付款 128 元。', text);
  }
});

test('a slash in prose after a URL is not part of its path', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const phrase of ['请不要付500元/年', '上限8GB/月', '限速不超过60公里/小时', '请在1/2前取消']) {
    const text = '见 https://example.org/a,' + phrase + '。';
    assert.equal(speechParts(text).join(''), '见 链接请看文字,' + phrase + '。', text);
  }
});

test('user information and parameter lists are not narration even when they contain punctuation', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const link of [
    'https://test:demo!123@example.org/path', 'https://test:测试@foo.example',
    'https://test1.alias:sample!@foo.example/path', 'https://abc.org/a?test=1&secret=abc,xyz',
    'https://abc.org/a?scope=alpha,beta,gamma', 'https://abc.org/a?attachments=first.zip,second.zip',
  ]) {
    assert.equal(speechParts('见 ' + link + '，不要付款。').join(''), '见 链接请看文字，不要付款。', link);
  }
});

test('a URL with an opaque value does not change what is read when prose follows after a space', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const value of ['prefix:TEST_ONLY_128', 'prefix:opaque', 'prefix:TEST', 'prefix:MixedCase',
    'alpha,beta,gamma', 'alpha,Beta,Gamma', 'file.zip,other.zip', 'one:two:three']) {
    for (const after of ['，不要付款。', ' 继续操作。', ' Please continue.']) {
      const text = '见 https://example.org/download?token=' + value + after;
      assert.equal(speechParts(text).join(''), '见 链接请看文字' + after, text);
    }
  }
});

test('a mixed-language subject and its warning stay together after a URL parameter', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const words of ['VIP用户不要', 'A组切勿', '18岁以下请勿', '3D用户禁止', 'Wi-Fi用户不能', 'B组**不要**']) {
    for (const separator of [',', '.', ';', '!', '?', ':']) {
      const before = '见 https://example.org/a?bill=123' + separator;
      const text = before + words + ' 付款 128 元。';
      assert.equal(speechParts(text).join(''), '见 链接请看文字' + separator +
        words.replaceAll('**', '') + ' 付款 128 元。', text);
    }
  }
});

test('punctuation inside opaque query values is not an opening emphasis marker', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const query of ['token=prefix._TEST_ONLY_128', 'fields=id,_internal,phone', 'key=abc:~section',
    'token=part.__TEST_ONLY_128', 'fields=one,_title,second', 'token=123,_internal,never_again']) {
    const url = 'https://example.org/download?' + query;
    assert.equal(speechParts('见 ' + url + '，不要付款。').join(''), '见 链接请看文字，不要付款。', url);
    assert.equal(speechParts('See ' + url + ',__Never__ pay.').join(''), 'See 链接请看文字,Never pay.', url);
  }
});

test('a warning marked across words after a URL keeps its first word and omits the query', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const url of ['https://example.org/a?bill=123,', 'https://example.org/a.',
    'https://example.org/a?fields=id,_internal,phone,', 'www.example.org/download?token=prefix._TEST_ONLY_128,']) {
    for (const phrase of ['NEVER pay', "Don't pay", 'Do not pay', 'Do NOT send', 'Don’t pay', 'Never pay more than']) {
      for (const mark of ['**', '__', '~~', '`']) {
        const text = 'See ' + url + mark + phrase + mark + ' 128 yuan.';
        assert.equal(speechParts(text).join(' '), 'See 链接请看文字' + url.at(-1) + phrase + ' 128 yuan.', text);
      }
    }
  }
});

test('a sentence after an English period or question mark preserves negation in full', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const url of ['https://example.org/a', 'https://example.org', 'www.example.org/a?a=2,3']) {
    for (const word of ['NEVER', 'Never', 'never', 'Not', 'No', 'Avoid', 'Please', "don't", 'Don’t']) {
      for (const stop of ['.', '?']) {
        const text = 'See ' + url + stop + word + ' pay 128 yuan.';
        assert.equal(speechParts(text).join(''), 'See 链接请看文字' + stop + word + ' pay 128 yuan.', text);
      }
    }
  }
});

test('currency rates are pronounced without modifying the amount, original captions or fractions', async t => {
  const f = await setup(t);
  f.speech.surface('closed');
  const caption = '见 链接请看文字,请不要付500元/年。';
  f.speech.published(randomUUID(), '见 https://example.org/a,请不要付500元/年。');
  assert.equal(f.pending[0].text, '见 链接请看文字,请不要付500元每年。');
  f.pending[0].gate.resolve(fakeAudio);
  await until(() => f.plays.length === 1);
  f.plays[0].start();
  assert.equal(f.active.caption, caption);
  f.plays[0].gate.resolve();
  await until(() => !f.active);
  f.speech.read(randomUUID(), '1/2 之前，限额 1,250.50 元/月。');
  assert.equal(f.pending[1].text, '1/2 之前，限额 1,250.50 元每月。');
});

test('a price and its billing period stay in one segment at both speech length limits', async () => {
  const { speechParts, pronunciation } = await import('../core/voice.ts');
  for (const rate of ['500 元/年', '500元/年', '1,250.50 元 / 月', '0.25元/小时', '-12.5 元/次']) {
    for (let width = 15; width <= 65; width++) {
      const parts = speechParts('甲'.repeat(width) + rate + '。');
      assert.ok(parts.some(part => part.includes(rate)), JSON.stringify(parts));
      assert.ok(parts.map(pronunciation).some(part => part.includes(rate.replace(/\s*\/\s*/, '每'))));
    }
  }
  const text = '请不要付' + '500 元/年，'.repeat(14) + '最后一项是 20 元/次。';
  const parts = speechParts(text);
  assert.equal(parts.join(''), text);
  assert.equal(parts.map(pronunciation).join(''), text.replaceAll('/', '每'));
});

test('punctuation cannot start an empty synthesis and prevent later sentences from playing', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.deepEqual(speechParts('先核对金额！！不要付款 128 元。'), ['先核对金额！！', '不要付款 128 元。']);
  assert.deepEqual(speechParts('Are you sure?! Do not pay.'), ['Are you sure?!', 'Do not pay.']);
  assert.deepEqual(speechParts('“核实了吗？”\n---\n先等一等。'), ['“核实了吗？”', '先等一等。']);
  assert.deepEqual(speechParts('...\n！\n—'), []);
  assert.deepEqual(speechParts('不要买。\n\n99%'), ['不要买。', '99%']);
  for (const width of [57, 58, 59, 60, 61, 62, 63, 64]) {
    const text = '甲'.repeat(width) + '500 元/年。不要付款。';
    const parts = speechParts(text);
    assert.equal(parts.join(''), text);
    assert.ok(parts.every(part => /[\p{L}\p{N}]/u.test(part)), JSON.stringify(parts));
  }
});

test('symbols in a condition after the URL do not turn it into query parameters', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const phrase of ['切勿使用A&B组', '只有A=B时才允许', '未确认前别点#1', '不要联系a@b.example', 'No', 'Avoid', 'Always']) {
    const text = '见 https://example.org/a,' + phrase + ' 付款。';
    assert.equal(speechParts(text).join(''), '见 链接请看文字,' + phrase + ' 付款。', text);
  }
  for (const condition of [';只有A=B时才允许', '?当x=y时才允许', '.未确认前别点#1', ':不要联系a@b.example']) {
    const text = '见 https://example.org' + condition + ' 付款。';
    assert.equal(speechParts(text).join(''), '见 链接请看文字' + condition + ' 付款。', text);
  }
});

test('a warning after a link survives in both the synthesis request and closed caption', async t => {
  const f = await setup(t);
  f.speech.surface('closed');
  for (const warning of [',**不要**', '.不要', ';__不要__', ':`不要`']) {
    let index = f.pending.length;
    const spoken = [];
    f.speech.published(randomUUID(), '见 https://example.org:443/a;b=1?q=2,3' + warning + ' 付款 128 元。');
    while (f.active) {
      const request = f.pending[index];
      spoken.push(request.text);
      request.gate.resolve(fakeAudio);
      await until(() => f.plays.length === index + 1);
      const playback = f.plays[index++];
      playback.start();
      assert.equal(f.active.caption, request.text);
      playback.gate.resolve();
      await turn();
    }
    assert.match(spoken.join(''), /链接请看文字.*不要 付款 128 元/);
    assert.doesNotMatch(spoken.join(''), /example|443|b=1|q=2/);
  }
});

test('an amount, percentage or time is not split at a speech segment boundary', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const token of ['12.50', '-12.5', '4,999.50', '08:30', '12.5%', '2026-12-28']) {
    for (let width = 64 - token.length; width < 65; width++) {
      const parts = speechParts('甲'.repeat(width) + token + ' 不能漏掉。');
      assert.ok(parts.some(p => p.includes(token)), JSON.stringify(parts));
    }
  }
  const digits = '1'.repeat(500);
  const parts = speechParts(digits);
  assert.equal(parts.join(''), digits);
  assert.ok(parts.every(part => part.length <= 160));
});

for (const surface of ['pinned', 'hover']) {
  test(surface + ' requires the exact published answer and playback id before any synthesis', async t => {
    const f = await setup(t);
    const id = randomUUID();
    f.speech.surface(surface);
    f.speech.published(id, '第一句。第二句。');
    const key = f.active.id;
    assert.equal(f.active.phase, 'waiting');
    f.speech.presented(randomUUID(), key);
    f.speech.presented(id, randomUUID());
    assert.equal(f.pending.length, 0);
    f.speech.presented(id, key);
    f.speech.presented(id, key);
    assert.equal(f.pending.length, 1);
    f.pending[0].gate.resolve(fakeAudio);
    await until(() => f.plays.length === 1);
    f.plays[0].start();
    assert.equal(f.active.phase, 'playing');
    assert.equal(f.active.caption, null);
    assert.equal(f.plays[0].ref.answerId, id);
    assert.equal(f.plays[0].ref.id, key);
    f.speech.surface('closed');
    assert.equal(f.active.caption, '第一句。');
    await until(() => f.pending.length === 2);
    f.pending[1].gate.resolve(fakeAudio);
    f.plays[0].gate.resolve();
    await until(() => f.plays.length === 2);
    f.plays[1].start();
    assert.equal(f.active.caption, '第二句。');
    f.plays[1].gate.resolve();
    await until(() => !f.active);
    assert.equal(f.speech.state().unavailable, false);
  });
}

test('closing while waiting starts once, timeout skips forever, permission lock discards a late result', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await setup(t);
  f.speech.surface('pinned');
  const id = randomUUID();
  f.speech.published(id, '等待绘制。');
  const key = f.active.id;
  t.mock.timers.tick(121);
  assert.equal(f.active, null);
  f.speech.presented(id, key);
  assert.equal(f.pending.length, 0);
  f.speech.published(randomUUID(), '可以先收起。');
  f.speech.surface('closed');
  assert.equal(f.pending.length, 1);
  f.deny();
  f.pending[0].gate.resolve(fakeAudio);
  await turn();
  assert.equal(f.plays.length, 0);
  assert.equal(f.active, null);
  f.speech.surface('hover');
  assert.equal(f.pending.length, 1);
});

test('a publication without audio or visible captions skips system permission checks', async t => {
  const f = await setup(t, false, false);
  f.speech.surface('closed');
  f.speech.published(randomUUID(), '文字回答。');
  f.preferences.captions = true;
  f.speech.surface('pinned');
  f.speech.published(randomUUID(), '展开显示全文。');
  assert.equal(f.permission.reads, 0);
  assert.equal(f.active, null);
  assert.equal(f.pending.length, 0);
});

test('immediate speech checks once before synthesis and again before playback', async t => {
  const f = await setup(t);
  f.speech.surface('closed');
  f.speech.published(randomUUID(), '先合成。');
  assert.equal(f.permission.reads, 1);
  assert.equal(f.pending.length, 1);
  f.permission.granted = false;
  f.pending[0].gate.resolve(fakeAudio);
  await turn();
  assert.equal(f.plays.length, 0);
  assert.equal(f.active, null);
});

test('permission lost while waiting for the answer to render prevents synthesis', async t => {
  const f = await setup(t);
  const id = randomUUID();
  f.speech.surface('pinned');
  f.speech.published(id, '等待呈现。');
  assert.equal(f.permission.reads, 1);
  f.permission.granted = false;
  f.speech.presented(id, f.active.id);
  assert.equal(f.pending.length, 0);
  assert.equal(f.active, null);
});

test('the first caption checks permission once and the next checks again after waiting', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await setup(t, false, true);
  f.speech.surface('closed');
  f.speech.published(randomUUID(), '第一句。第二句。');
  assert.equal(f.permission.reads, 1);
  assert.equal(f.active.caption, '第一句。');
  f.permission.granted = false;
  t.mock.timers.tick(2200);
  await turn();
  assert.equal(f.active, null);
  assert.equal(f.changes.some(c => c.playback?.caption === '第二句。'), false);
});

for (const voice of [false,true]) for (const captions of [false,true]) {
  test('collapsed settings voice=' + voice + ' captions=' + captions + ' and independent manual replay', async t => {
    const f = await setup(t, voice, captions);
    f.speech.surface('closed');
    const answerId = randomUUID();
    const text = '可朗读的回答。';
    f.speech.published(answerId, text);
    assert.equal(f.pending.length, Number(voice));
    if (voice) {
      f.pending[0].gate.resolve(fakeAudio);
      await until(() => f.plays.length);
      f.plays[0].start();
    }
    assert.equal(f.active?.caption ?? null, captions ? text : null);
    const before = f.active;
    for (const enabled of [true, false]) {
      f.preferences.inputCaptions = enabled;
      f.speech.preference('inputCaptions', enabled);
      assert.deepEqual(f.active, before);
      assert.equal(f.pending.length, Number(voice));
    }
    f.speech.stop();
    assert.equal(f.active, null);
    f.speech.read(answerId, text);
    assert.equal(f.pending.length, 1 + Number(voice));
  });
}

for (const cause of ['new input', 'disabled', 'stop', 'close', 'permission']) {
  test('interrupt during synthesis and playback drops late callbacks after ' + cause, async t => {
    for (const stage of ['synthesis','playback']) {
      const f = await setup(t);
      f.speech.surface('closed');
      f.speech.published(randomUUID(), '旧回答。旧回答第二句。');
      const { id } = f.active;
      if (stage === 'playback') {
        f.pending[0].gate.resolve(fakeAudio);
        await until(() => f.plays.length);
        f.plays[0].start();
      }
      if (cause === 'disabled') {
        f.preferences.voice = false;
        f.speech.preference('voice', false);
      } else if (cause === 'permission') f.deny();
      else if (cause === 'close') f.speech.close();
      else if (cause === 'stop') f.speech.stop(id);
      else f.speech.stop();
      assert.ok(f.pending[0].signal.aborted);
      assert.equal(f.active, null);
      if (!['close','permission'].includes(cause)) {
        f.speech.read(randomUUID(), '新回答');
        assert.throws(() => f.speech.stop(id), /stale/);
      }
      const latest = f.active?.id;
      f.pending[0].gate.resolve(fakeAudio);
      f.plays[0]?.start();
      f.plays[0]?.gate.resolve();
      await turn();
      assert.equal(f.active?.id, latest);
      assert.equal(f.plays.length, stage === 'playback' ? 1 : 0);
    }
  });
}

test('both synthesis and output failure set a recoverable speech notice without generating a new answer', async t => {
  for (const phase of ['model', 'output']) {
    const f = await setup(t);
    f.speech.surface('closed');
    f.speech.published(randomUUID(), '不能合成或播放');
    if (phase === 'model') f.pending[0].gate.reject(new Error('missing'));
    else {
      f.pending[0].gate.resolve(fakeAudio);
      await until(() => f.plays.length);
      f.plays[0].gate.reject(new Error('unavailable'));
    }
    await until(() => !f.active);
    assert.equal(f.speech.state().unavailable, true);
    assert.equal(f.pending.length, 1);
  }
});

test('code samples cannot close the outer block or swallow a following warning', async () => {
  const { speechParts } = await import('../core/voice.ts');
  const text = ['```md', '> ```js', 'let secret = 123', '```', '**不要付款**。'].join('\n');
  assert.deepEqual(speechParts(text), ['代码请看文字。', '不要付款。']);
  assert.deepEqual(speechParts('> ```\n> 代码\n下一条是**不要**。'), ['代码请看文字。', '下一条是不要。']);
});

test('a number continuing a paragraph is not an ordered list marker', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.deepEqual(speechParts('总金额是\n128. Do not pay yet.'), ['总金额是','128.', 'Do not pay yet.']);
});

test('emphasis can cross a line break or end at a URL without swallowing a warning', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.deepEqual(speechParts('是用户和**对话\n助手的关系**。'), ['是用户和对话', '助手的关系。']);
  assert.deepEqual(speechParts('**参考 https://example.org**不要 付款 128 元。'), ['参考 链接请看文字不要 付款 128 元。']);
});

test('single-column tables and compact separators produce only the table prompt', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.deepEqual(speechParts('| 数额 |\n|---|\n| 128 元 |\n\n| A | B |\n| - | - |\n| x | y |'), ['表格请看文字。','表格请看文字。']);
});

test('emphasis inside an opaque URL must not become separate spoken text', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.deepEqual(speechParts('见 https://example.org/a?token=abc*abc*def，注意。'), ['见 链接请看文字，注意。']);
  assert.deepEqual(speechParts('见 https://example.org/search?pattern=*foo*&other=_bar_,**不要**付款。'),
    ['见 链接请看文字,不要付款。']);
});

test('a prose warning directly below the last row remains audible', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.deepEqual(speechParts('A | B\n--- | ---\n12 | 34\n**不要**付款。'), ['表格请看文字。','不要付款。']);
});

test('plain prose beyond the layout budget still reaches the final sentence', async () => {
  const { speechParts } = await import('../core/voice.ts');
  const text = '内容。'.repeat(22_000) + '不要付款。';
  assert.equal(speechParts(text).at(-1), '不要付款。');
});

test('completed emphasis before a URL never reveals a path or a query with delimiters', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const text of ['__重要__ 见 https://example.org/a_b_说明?token=123。', '**重要** 见 https://example.org/a*中文?token=123。']) {
    assert.deepEqual(speechParts(text), ['重要 见 链接请看文字。']);
  }
  assert.deepEqual(speechParts('**参考 https://example.org**. See next.'), ['参考 链接请看文字.', 'See next.']);
  assert.deepEqual(speechParts('A|B\n---|---\nhttps://example.org|支付 128 元\n不要付款。'), ['表格请看文字。', '不要付款。']);
});

test('pipes in a bare URL are never assumed to separate table cells in prose', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.deepEqual(speechParts('见 https://example.org/a|b?token=123，别付款。'), ['见 链接请看文字，别付款。']);
  assert.deepEqual(speechParts('总计2*3.5*4元。'), ['总计2*3.5*4元。']);
});

test('signed and parenthesized operands keep their multiplication signs in speech', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const text of ['2*3*(4+5)=54', '1*2*-3=-6', '(1+2)*3*+4=36', 'x*y*(-z)']) {
    assert.deepEqual(speechParts(text), [text]);
  }
});

test('the closing emphasis at a URL precedes punctuation and billing rates', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.deepEqual(speechParts('**参考 https://example.org**,不要支付 128 元。'), ['参考 链接请看文字,不要支付 128 元。']);
  assert.deepEqual(speechParts('**参考 https://example.org**不要付500元/年。'), ['参考 链接请看文字不要付500元/年。']);
});

test('a mark in an identifier or a formula cannot expose an address suffix', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.deepEqual(speechParts('下载 foo_bar https://example.org/file_文档/secret.pdf。'), ['下载 foo_bar 链接请看文字。']);
  assert.deepEqual(speechParts('2*3 = 6，参考 https://example.org/*中文/secret.pdf。'), ['2*3 = 6，参考 链接请看文字。']);
});

test('emphasis after a colon or an assignment keeps the spoken words', async () => {
  const { speechParts } = await import('../core/voice.ts');
  assert.equal(speechParts('x=1;y=**不同意**。').join(''), 'x=1;y=不同意。');
  for (const [message, expected] of [
    ['**DO_NOT** pay 128 yuan.', 'DO_NOT pay 128 yuan.'],
    ['__NEVER, ever__ pay 128 yuan.', 'NEVER, ever pay 128 yuan.'],
    ['__STOP!__', 'STOP!'],
  ]) {
    assert.deepEqual(speechParts('See https://example.org/a:' + message), ['See 链接请看文字:' + expected]);
  }
});

test('prices and later slashes do not turn the start of a sentence into an address', async () => {
  const { speechParts } = await import('../core/voice.ts');
  for (const phrase of [':DO_NOT!128元/月。', ':USD128/月，请核对。', ':USD128 per month.', ',USD128/month.']) {
    assert.deepEqual(speechParts('See https://example.org/pricing' + phrase), speechParts('See 链接请看文字' + phrase));
  }
});
