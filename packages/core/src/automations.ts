/**
 * Automations run where devices stay connected (the bridge and the desktop app):
 * - switch a Panda PWR off a while after a Snapmaker U1 finishes a print, once the nozzle has cooled
 * - run a Panda Breath while a U1 prints, and switch it off a while after the print ends
 * - switch a Panda PWR off a while after a Panda Breath finishes drying
 * - switch a Panda PWR off every day at a set time, unless its printer is printing
 */
import { breathCommands } from './devices/breath';
import { pwrCommands } from './devices/pwr';
import { isObject, type Command } from './envelope';
import type { DeviceView } from './registry';

export interface PowerOffAfterPrint {
  readonly id: string;
  readonly type: 'pwr-off-after-print';
  readonly enabled: boolean;
  readonly printerId: string;
  readonly pwrId: string;
  /** Minutes to wait after the print finishes. */
  readonly delayMinutes: number;
}

export interface BreathWithPrint {
  readonly id: string;
  readonly type: 'breath-with-print';
  readonly enabled: boolean;
  readonly printerId: string;
  readonly breathId: string;
  /** Minutes the Breath keeps running after the print ends; 0 switches it off straight away. */
  readonly offDelayMinutes: number;
}

export interface PowerOffAfterDrying {
  readonly id: string;
  readonly type: 'pwr-off-after-drying';
  readonly enabled: boolean;
  readonly breathId: string;
  readonly pwrId: string;
  readonly delayMinutes: number;
}

export interface PowerOffAtTime {
  readonly id: string;
  readonly type: 'pwr-off-at-time';
  readonly enabled: boolean;
  readonly pwrId: string;
  /** Local time on the machine running Panda Hub, "HH:MM". */
  readonly time: string;
  /** Leave the power on while this printer prints. */
  readonly printerId: string | null;
}

export type Automation = PowerOffAfterPrint | BreathWithPrint | PowerOffAfterDrying | PowerOffAtTime;
export type AutomationType = Automation['type'];

export const AUTOMATION_LIMITS = {
  delayMinutes: { min: 1, max: 120 },
  offDelayMinutes: { min: 0, max: 120 },
  /** The nozzle must be at or below this before power is cut. */
  coolNozzleC: 50,
  /** Give up waiting for the nozzle to cool after this long, and leave the power on. */
  maxCoolWaitMinutes: 60,
  maxAutomations: 20,
} as const;

/** A step an automation is waiting to take, saved so a restart doesn't lose it. */
export interface PendingAction {
  readonly automationId: string;
  /** When it runs, in ms since 1970. */
  readonly dueAt: number;
  /** Minutes already spent waiting for a nozzle to cool. */
  readonly waitedMinutes: number;
}

export class AutomationError extends Error {}

/** The devices an automation uses, so it can be dropped when one is forgotten. */
export function automationDevices(automation: Automation): readonly string[] {
  switch (automation.type) {
    case 'pwr-off-after-print':
      return [automation.printerId, automation.pwrId];
    case 'breath-with-print':
      return [automation.printerId, automation.breathId];
    case 'pwr-off-after-drying':
      return [automation.breathId, automation.pwrId];
    case 'pwr-off-at-time':
      return automation.printerId ? [automation.pwrId, automation.printerId] : [automation.pwrId];
  }
}

function requireId(value: unknown, where: string, what: string): string {
  if (typeof value !== 'string' || value === '' || value.length > 200) throw new AutomationError(`${where} needs ${what}`);
  return value;
}

function requireMinutes(value: unknown, where: string, limits: { readonly min: number; readonly max: number }): number {
  if (!Number.isInteger(value) || (value as number) < limits.min || (value as number) > limits.max) {
    throw new AutomationError(`${where}: wait from ${limits.min} to ${limits.max} minutes`);
  }
  return value as number;
}

function parseOne(item: Record<string, unknown>, where: string): Automation {
  const id = item.id as string;
  const enabled = item.enabled as boolean;
  switch (item.type) {
    case 'pwr-off-after-print':
      return {
        id,
        type: item.type,
        enabled,
        printerId: requireId(item.printerId, where, 'a printer'),
        pwrId: requireId(item.pwrId, where, 'a Panda PWR'),
        delayMinutes: requireMinutes(item.delayMinutes, where, AUTOMATION_LIMITS.delayMinutes),
      };
    case 'breath-with-print':
      return {
        id,
        type: item.type,
        enabled,
        printerId: requireId(item.printerId, where, 'a printer'),
        breathId: requireId(item.breathId, where, 'a Panda Breath'),
        offDelayMinutes: requireMinutes(item.offDelayMinutes, where, AUTOMATION_LIMITS.offDelayMinutes),
      };
    case 'pwr-off-after-drying':
      return {
        id,
        type: item.type,
        enabled,
        breathId: requireId(item.breathId, where, 'a Panda Breath'),
        pwrId: requireId(item.pwrId, where, 'a Panda PWR'),
        delayMinutes: requireMinutes(item.delayMinutes, where, AUTOMATION_LIMITS.delayMinutes),
      };
    case 'pwr-off-at-time': {
      if (typeof item.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(item.time)) throw new AutomationError(`${where}: give a time like 23:30`);
      const printerId = item.printerId === null || item.printerId === undefined ? null : requireId(item.printerId, where, 'a printer');
      return { id, type: item.type, enabled, pwrId: requireId(item.pwrId, where, 'a Panda PWR'), time: item.time, printerId };
    }
    default:
      throw new AutomationError(`${where} has an unknown type`);
  }
}

/** Check a list sent by the app. Throws AutomationError with a message the user can act on. */
export function parseAutomations(value: unknown): readonly Automation[] {
  if (!Array.isArray(value)) throw new AutomationError('Send a list of automations');
  if (value.length > AUTOMATION_LIMITS.maxAutomations) throw new AutomationError(`At most ${AUTOMATION_LIMITS.maxAutomations} automations`);
  const ids = new Set<string>();
  return value.map((item, index) => {
    const where = `Automation ${index + 1}`;
    if (!isObject(item)) throw new AutomationError(`${where} has an unknown type`);
    if (typeof item.id !== 'string' || !/^[a-z0-9-]{1,40}$/i.test(item.id) || ids.has(item.id)) throw new AutomationError(`${where} needs a unique id`);
    if (typeof item.enabled !== 'boolean') throw new AutomationError(`${where}: enabled must be true or false`);
    ids.add(item.id);
    return parseOne(item, where);
  });
}

/** Saved pending steps; anything malformed is dropped rather than acted on. */
export function parsePendingActions(value: unknown): readonly PendingAction[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) =>
    isObject(item) && typeof item.automationId === 'string' && Number.isFinite(item.dueAt) && Number.isInteger(item.waitedMinutes)
      ? [{ automationId: item.automationId, dueAt: item.dueAt as number, waitedMinutes: item.waitedMinutes as number }]
      : [],
  );
}

export interface AutomationHub {
  get(id: string): DeviceView;
  send(id: string, commands: readonly Command[]): Promise<void>;
}

export interface AutomationRunnerDeps {
  readonly hub: AutomationHub;
  /** Told what an automation did, or why it didn't. */
  readonly report: (device: Pick<DeviceView, 'id' | 'name'>, title: string, body: string) => void;
  /** Told whenever the waiting steps change, to save them. */
  readonly onPendingChange?: (pending: readonly PendingAction[]) => void;
  readonly now?: () => number;
}

const MINUTE = 60_000;
/** How often daily schedules are checked. */
const CLOCK_TICK_MS = 20_000;

function isPrinting(device: DeviceView | undefined): boolean {
  return device?.state.kind === 'u1' && (device.state.printState === 'printing' || device.state.printState === 'paused');
}

function isDrying(device: DeviceView | undefined): boolean {
  return device?.state.kind === 'breath' && device.state.drying.running === true;
}

function localTime(ms: number): { readonly day: string; readonly time: string } {
  const date = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return { day: `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`, time: `${two(date.getHours())}:${two(date.getMinutes())}` };
}

interface Waiting {
  readonly timer: ReturnType<typeof setTimeout>;
  readonly dueAt: number;
  readonly waitedMinutes: number;
}

export class AutomationRunner {
  private automations: readonly Automation[] = [];
  /** What each device was doing at its last update while connected. */
  private printing: ReadonlyMap<string, boolean> = new Map();
  private drying: ReadonlyMap<string, boolean> = new Map();
  /** One waiting step per automation. */
  private waiting: ReadonlyMap<string, Waiting> = new Map();
  /** The day each daily schedule last ran, so it runs once a day. */
  private ranOn: ReadonlyMap<string, string> = new Map();
  private clock: ReturnType<typeof setInterval> | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: AutomationRunnerDeps) {
    this.now = deps.now ?? Date.now;
  }

  list(): readonly Automation[] {
    return this.automations;
  }

  pending(): readonly PendingAction[] {
    return [...this.waiting].map(([automationId, item]) => ({ automationId, dueAt: item.dueAt, waitedMinutes: item.waitedMinutes }));
  }

  /** Use a new list. Steps already waiting carry on for automations that didn't change. */
  set(automations: readonly Automation[]): void {
    const before = new Map(this.automations.map((item) => [item.id, JSON.stringify(item)]));
    this.automations = automations;
    const kept = new Map(automations.filter((item) => item.enabled).map((item) => [item.id, JSON.stringify(item)]));
    [...this.waiting.keys()].forEach((id) => {
      if (kept.get(id) !== before.get(id)) this.cancel(id);
    });
    // A schedule set for later today should still run today.
    automations.forEach((item) => {
      if (item.type === 'pwr-off-at-time' && before.get(item.id) !== JSON.stringify(item)) this.ranOn = this.withoutKey(this.ranOn, item.id);
    });
    this.ensureClock();
    this.changed();
  }

  /** Pick up steps saved before a restart. Ones that came due while stopped run now. */
  restore(pending: readonly PendingAction[]): void {
    pending.forEach((item) => {
      const automation = this.automations.find((candidate) => candidate.id === item.automationId);
      if (!automation?.enabled || this.waiting.has(item.automationId)) return;
      this.schedule(automation, Math.max(0, item.dueAt - this.now()), item.waitedMinutes);
    });
  }

  stop(): void {
    this.waiting.forEach((item) => clearTimeout(item.timer));
    this.waiting = new Map();
    if (this.clock) clearInterval(this.clock);
    this.clock = null;
  }

  /** Feed every device update. */
  update(device: DeviceView): void {
    // A device that dropped off keeps its last state; don't act on old news.
    if (device.status !== 'open') return;
    if (device.state.kind === 'u1') this.updatePrinter(device);
    if (device.state.kind === 'breath') this.updateBreath(device);
  }

  private updatePrinter(device: DeviceView): void {
    const known = this.printing.has(device.id);
    const was = this.printing.get(device.id) ?? false;
    const now = isPrinting(device);
    this.printing = new Map(this.printing).set(device.id, now);
    for (const automation of this.automations) {
      if (!automation.enabled) continue;
      if (automation.type === 'pwr-off-after-print' && automation.printerId === device.id) {
        // A new print cancels a pending switch-off.
        if (now) this.cancel(automation.id);
        else if (was && device.state.kind === 'u1' && device.state.printState === 'complete') this.schedule(automation, automation.delayMinutes * MINUTE, 0);
      }
      if (automation.type === 'breath-with-print' && automation.printerId === device.id) {
        if (now && (!was || !known)) {
          this.cancel(automation.id);
          void this.breathOn(automation, device);
        } else if (was && !now) {
          this.schedule(automation, automation.offDelayMinutes * MINUTE, 0);
        }
      }
    }
  }

  private updateBreath(device: DeviceView): void {
    const was = this.drying.get(device.id) ?? false;
    const now = isDrying(device);
    this.drying = new Map(this.drying).set(device.id, now);
    for (const automation of this.automations) {
      if (!automation.enabled || automation.type !== 'pwr-off-after-drying' || automation.breathId !== device.id) continue;
      if (now) this.cancel(automation.id);
      else if (was) this.schedule(automation, automation.delayMinutes * MINUTE, 0);
    }
  }

  private ensureClock(): void {
    const needed = this.automations.some((item) => item.enabled && item.type === 'pwr-off-at-time');
    if (needed && !this.clock) {
      this.clock = setInterval(() => this.tick(), CLOCK_TICK_MS);
      (this.clock as { unref?: () => void }).unref?.();
    } else if (!needed && this.clock) {
      clearInterval(this.clock);
      this.clock = null;
    }
  }

  /** Run daily schedules whose minute has come. */
  tick(): void {
    const { day, time } = localTime(this.now());
    for (const automation of this.automations) {
      if (!automation.enabled || automation.type !== 'pwr-off-at-time' || automation.time !== time || this.ranOn.get(automation.id) === day) continue;
      this.ranOn = new Map(this.ranOn).set(automation.id, day);
      void this.offAtTime(automation);
    }
  }

  private schedule(automation: Automation, delayMs: number, waitedMinutes: number): void {
    this.cancel(automation.id);
    const timer = setTimeout(() => {
      this.waiting = this.withoutKey(this.waiting, automation.id);
      this.changed();
      void this.act(automation, waitedMinutes);
    }, delayMs);
    this.waiting = new Map(this.waiting).set(automation.id, { timer, dueAt: this.now() + delayMs, waitedMinutes });
    this.changed();
  }

  private cancel(id: string): void {
    const item = this.waiting.get(id);
    if (!item) return;
    clearTimeout(item.timer);
    this.waiting = this.withoutKey(this.waiting, id);
    this.changed();
  }

  private withoutKey<T>(map: ReadonlyMap<string, T>, id: string): ReadonlyMap<string, T> {
    const next = new Map(map);
    next.delete(id);
    return next;
  }

  private changed(): void {
    this.deps.onPendingChange?.(this.pending());
  }

  private device(id: string): DeviceView | null {
    try {
      return this.deps.hub.get(id);
    } catch {
      return null; // Forgotten.
    }
  }

  private act(automation: Automation, waitedMinutes: number): Promise<void> {
    switch (automation.type) {
      case 'pwr-off-after-print':
        return this.offAfterPrint(automation, waitedMinutes);
      case 'breath-with-print':
        return this.breathOff(automation);
      case 'pwr-off-after-drying':
        return this.offAfterDrying(automation);
      case 'pwr-off-at-time':
        return this.offAtTime(automation);
    }
  }

  private async offAfterPrint(automation: PowerOffAfterPrint, waitedMinutes: number): Promise<void> {
    const printer = this.device(automation.printerId);
    const pwr = this.device(automation.pwrId);
    if (!printer || !pwr || isPrinting(printer)) return;
    const nozzle = printer.state.kind === 'u1' ? Math.max(...printer.state.nozzles.map((n) => n.temp ?? 0), 0) : 0;
    if (nozzle > AUTOMATION_LIMITS.coolNozzleC) {
      if (waitedMinutes >= AUTOMATION_LIMITS.maxCoolWaitMinutes) {
        this.deps.report(pwr, 'Power left on', `${printer.name}'s nozzle is still ${Math.round(nozzle)}°C, so ${pwr.name} was not switched off.`);
        return;
      }
      this.schedule(automation, MINUTE, waitedMinutes + 1);
      return;
    }
    await this.switchOff(pwr, `${pwr.name} switched off ${automation.delayMinutes} min after ${printer.name} finished.`);
  }

  private async offAfterDrying(automation: PowerOffAfterDrying): Promise<void> {
    const breath = this.device(automation.breathId);
    const pwr = this.device(automation.pwrId);
    if (!breath || !pwr || isDrying(breath)) return;
    await this.switchOff(pwr, `${pwr.name} switched off ${automation.delayMinutes} min after ${breath.name} finished drying.`);
  }

  private async offAtTime(automation: PowerOffAtTime): Promise<void> {
    const pwr = this.device(automation.pwrId);
    if (!pwr) return;
    const printer = automation.printerId ? this.device(automation.printerId) : null;
    if (printer && isPrinting(printer)) {
      this.deps.report(pwr, 'Power left on', `${printer.name} is printing, so ${pwr.name} was not switched off at ${automation.time}.`);
      return;
    }
    await this.switchOff(pwr, `${pwr.name} switched off at ${automation.time}, as scheduled.`);
  }

  private async switchOff(pwr: DeviceView, done: string): Promise<void> {
    if (pwr.state.kind !== 'pwr' || pwr.state.powerOn !== true) return;
    try {
      await this.deps.hub.send(pwr.id, pwrCommands.power(false));
      this.deps.report(pwr, 'Switched off', done);
    } catch (error) {
      this.deps.report(pwr, "Couldn't switch off", `${pwr.name} didn't switch off: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }

  private async breathOn(automation: BreathWithPrint, printer: DeviceView): Promise<void> {
    const breath = this.device(automation.breathId);
    if (!breath || breath.state.kind !== 'breath' || breath.state.on === true) return;
    try {
      await this.deps.hub.send(breath.id, breathCommands.power(true));
      this.deps.report(breath, 'Panda Breath on', `${breath.name} switched on because ${printer.name} started printing.`);
    } catch (error) {
      this.deps.report(breath, "Couldn't switch on", `${breath.name} didn't switch on for the print: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }

  private async breathOff(automation: BreathWithPrint): Promise<void> {
    const breath = this.device(automation.breathId);
    const printer = this.device(automation.printerId);
    if (!breath || breath.state.kind !== 'breath' || breath.state.on !== true || isPrinting(printer ?? undefined)) return;
    // Leave it alone if someone started drying filament on it meanwhile.
    if (isDrying(breath)) return;
    try {
      await this.deps.hub.send(breath.id, breathCommands.power(false));
      this.deps.report(breath, 'Panda Breath off', `${breath.name} switched off after ${printer?.name ?? 'the printer'} finished.`);
    } catch (error) {
      this.deps.report(breath, "Couldn't switch off", `${breath.name} didn't switch off after the print: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }
}
