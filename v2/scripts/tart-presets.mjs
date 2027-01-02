// Guest argv only. Never pass through an arbitrary host command or path.
export function guestCommand(name, out) {
  const commands = {
    preview: ['v2/smoke.mjs', out],
    packaged: ['v2/smoke.mjs', '--packaged', out],
    home: ['v2/scripts/home-journey.mjs', '--packaged', out],
    errors: ['v2/scripts/error-journey.mjs', '--packaged', out],
    interrupt: ['v2/scripts/interrupt-home.mjs', '--packaged', out],
    voice: ['v2/scripts/voice-journey.mjs', '--packaged', out],
    'voice-preview': ['v2/scripts/voice-journey.mjs', out],
    'pi-preview': ['v2/scripts/probe-pi.mjs'],
    pi: ['v2/scripts/probe-pi.mjs', '--packaged'],
    models: ['v2/scripts/probe-models.mjs', '--packaged'],
    recovery: ['v2/scripts/probe-recovery.mjs', out],
    'probe-home-preview': ['v2/scripts/probe-home.mjs'],
    'probe-home': ['v2/scripts/probe-home.mjs', '--packaged'],
    'probe-voice': ['v2/scripts/probe-voice.mjs', '--packaged'],
    'voice-timing': ['v2/scripts/voice-timing.mjs', '--packaged', '--pairs'],
    startup: ['v2/scripts/measure-startup.mjs'],
    settings: ['v2/scripts/measure-settings.mjs'],
    clip: ['v2/scripts/record-voice.mjs', out],
    'warning-clip': ['v2/scripts/record-voice.mjs', out, '--warning'],
    'local-model': ['v2/scripts/probe-local-model.mjs', out],
    'local-home': ['v2/scripts/probe-local-home.mjs', out],
  };
  if (!Object.hasOwn(commands, name)) throw new Error('可用的 Tart 验证项目：' + Object.keys(commands).join(', '));
  return commands[name];
}
