/**
 * Automations run where devices stay connected (the bridge and the desktop app).
 * The one kind so far: switch a Panda PWR off a while after a Snapmaker U1 finishes a print,
 * once the nozzle has cooled, so the hotend fan has done its job first.
 */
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

export type Automation = PowerOffAfterPrint;

export const AUTOMATION_LIMITS = {
  delayMinutes: { min: 1, max: 120 },
  /** The nozzle must be at or below this before power is cut. */
  coolNozzleC: 50,
  /** Give up waiting for the nozzle to cool after this long, and leave the power on. */
  maxCoolWaitMinutes: 60,
  maxAutomations: 20,
} as const;

export class AutomationError extends Error {}

/** Check a list sent by the app. Throws AutomationError with a message the user can act on. */
export function parseAutomations(value: unknown): readonly Automation[] {
  if (!Array.isArray(value)) throw new AutomationError('Send a list of automations');
  if (value.length > AUTOMATION_LIMITS.maxAutomations) throw new AutomationError(`At most ${AUTOMATION_LIMITS.maxAutomations} automations`);
  const ids = new Set<string>();
  return value.map((item, index) => {
    const where = `Automation ${index + 1}`;
    if (!isObject(item) || item.type !== 'pwr-off-after-print') throw new AutomationError(`${where} has an unknown type`);
    const { id, enabled, printerId, pwrId, delayMinutes } = item;
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,40}$/i.test(id) || ids.has(id)) throw new AutomationError(`${where} needs a unique id`);
    if (typeof enabled !== 'boolean') throw new AutomationError(`${where}: enabled must be true or false`);
    if (typeof printerId !== 'string' || printerId === '' || typeof pwrId !== 'string' || pwrId === '') {
      throw new AutomationError(`${where} needs a printer and a Panda PWR`);
    }
    const { min, max } = AUTOMATION_LIMITS.delayMinutes;
    if (!Number.isInteger(delayMinutes) || (delayMinutes as number) < min || (delayMinutes as number) > max) {
      throw new AutomationError(`${where}: wait from ${min} to ${max} minutes`);
    }
    ids.add(id);
    return { id, type: 'pwr-off-after-print', enabled, printerId, pwrId, delayMinutes: delayMinutes as number };
  });
}

export interface AutomationHub {
  get(id: string): DeviceView;
  send(id: string, commands: readonly Command[]): Promise<void>;
}

export interface AutomationRunnerDeps {
  readonly hub: AutomationHub;
  /** Told what an automation did, or why it didn't. */
  readonly report: (device: Pick<DeviceView, 'id' | 'name'>, title: string, body: string) => void;
}

const MINUTE = 60_000;

function isPrinting(device: DeviceView | undefined): boolean {
  return device?.state.kind === 'u1' && (device.state.printState === 'printing' || device.state.printState === 'paused');
}

export class AutomationRunner {
  private automations: readonly Automation[] = [];
  private printing: ReadonlyMap<string, boolean> = new Map();
  /** One timer per automation that is waiting to act. */
  private timers: ReadonlyMap<string, ReturnType<typeof setTimeout>> = new Map();

  constructor(private readonly deps: AutomationRunnerDeps) {}

  list(): readonly Automation[] {
    return this.automations;
  }

  set(automations: readonly Automation[]): void {
    this.automations = automations;
    // Anything waiting under an old rule starts again from the next finished print.
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers = new Map();
  }

  stop(): void {
    this.set(this.automations);
  }

  /** Feed every device update. */
  update(device: DeviceView): void {
    if (device.state.kind !== 'u1') return;
    const wasPrinting = this.printing.get(device.id) ?? false;
    const nowPrinting = isPrinting(device);
    this.printing = new Map(this.printing).set(device.id, nowPrinting);
    for (const automation of this.automations) {
      if (!automation.enabled || automation.printerId !== device.id) continue;
      // A new print cancels a pending switch-off.
      if (nowPrinting) this.cancel(automation.id);
      else if (wasPrinting && device.state.printState === 'complete') this.schedule(automation, automation.delayMinutes * MINUTE, 0);
    }
  }

  private schedule(automation: Automation, delayMs: number, waitedMinutes: number): void {
    this.cancel(automation.id);
    const timer = setTimeout(() => {
      this.timers = this.without(automation.id);
      void this.act(automation, waitedMinutes);
    }, delayMs);
    this.timers = new Map(this.timers).set(automation.id, timer);
  }

  private cancel(id: string): void {
    const timer = this.timers.get(id);
    if (!timer) return;
    clearTimeout(timer);
    this.timers = this.without(id);
  }

  private without(id: string): ReadonlyMap<string, ReturnType<typeof setTimeout>> {
    const next = new Map(this.timers);
    next.delete(id);
    return next;
  }

  private async act(automation: Automation, waitedMinutes: number): Promise<void> {
    let printer: DeviceView;
    let pwr: DeviceView;
    try {
      printer = this.deps.hub.get(automation.printerId);
      pwr = this.deps.hub.get(automation.pwrId);
    } catch {
      return; // One of the devices was forgotten.
    }
    if (isPrinting(printer)) return;
    const nozzle = printer.state.kind === 'u1' ? Math.max(...printer.state.nozzles.map((n) => n.temp ?? 0), 0) : 0;
    if (nozzle > AUTOMATION_LIMITS.coolNozzleC) {
      if (waitedMinutes >= AUTOMATION_LIMITS.maxCoolWaitMinutes) {
        this.deps.report(pwr, 'Power left on', `${printer.name}'s nozzle is still ${Math.round(nozzle)}°C, so ${pwr.name} was not switched off.`);
        return;
      }
      this.schedule(automation, MINUTE, waitedMinutes + 1);
      return;
    }
    if (pwr.state.kind !== 'pwr' || pwr.state.powerOn !== true) return;
    try {
      await this.deps.hub.send(pwr.id, pwrCommands.power(false));
      this.deps.report(pwr, 'Printer switched off', `${pwr.name} switched off ${automation.delayMinutes} min after ${printer.name} finished.`);
    } catch (error) {
      this.deps.report(pwr, "Couldn't switch off", `${pwr.name} didn't switch off after the print: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }
}
