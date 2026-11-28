import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultPiSettings, parseStoredPiSettings, piSettingsSchema } from '../src/pi/pi-contract.ts';

test('模型设置 v3：平级 Agent 采用单一默认模型并严格拒绝角色字段',()=>{
 const settings={version:3,agent:{provider:'openai',model:'gpt',thinkingLevel:'high'},timeoutMinutes:5,maxTurns:16};
 assert.deepEqual(piSettingsSchema.parse(settings),settings);
 assert.throws(()=>piSettingsSchema.parse({...settings,manager:settings.agent}));
});
test('旧 v1 单模型设置迁移为默认 Agent，保留运行限制',()=>{
 assert.deepEqual(parseStoredPiSettings({version:1,provider:'kimi-coding',model:'k3',thinkingLevel:'high',timeoutMinutes:7,maxTurns:20}),
 {version:3,agent:{provider:'kimi-coding',model:'k3',thinkingLevel:'high'},timeoutMinutes:7,maxTurns:20});
});
test('旧 v2 角色设置迁移为默认 Agent，保留原交互入口模型',()=>{
 assert.deepEqual(parseStoredPiSettings({version:2,manager:{provider:'openai',model:'main',thinkingLevel:'high'},worker:{provider:'other',model:'worker',thinkingLevel:'low'},timeoutMinutes:8,maxTurns:30}),
 {version:3,agent:{provider:'openai',model:'main',thinkingLevel:'high'},timeoutMinutes:8,maxTurns:30});
});
test('默认模型为空选择，设置版本和运行限制严格校验',()=>{
 assert.deepEqual(defaultPiSettings(),{version:3,agent:{provider:'',model:'',thinkingLevel:'medium'},timeoutMinutes:5,maxTurns:16});
 assert.throws(()=>parseStoredPiSettings({...defaultPiSettings(),version:4}));
 assert.throws(()=>piSettingsSchema.parse({...defaultPiSettings(),maxTurns:1}));
});
