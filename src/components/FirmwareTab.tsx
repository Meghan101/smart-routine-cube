import { useState } from 'react';
import sketch from '../../firmware/smart_routine_cube/smart_routine_cube.ino?raw';
import { cloudKey, cloudUrl } from '../lib/cloud.ts';
import type { DeviceKey } from '../lib/cube-client.ts';
import { useAction, useClient } from '../lib/hooks.ts';
import { Button, Code, ConfirmButton, CopyButton, Message, Panel, Segmented } from './ui.tsx';

type View = 'code' | 'wiring' | 'flash' | 'test';
const VIEWS: { value: View; label: string }[] = [
  { value: 'code', label: 'Sketch' },
  { value: 'wiring', label: 'Wiring' },
  { value: 'flash', label: 'Upload steps' },
  { value: 'test', label: 'Test without a cube' },
];

const WIRING: { title: string; note: string; pins: [string, string, string][] }[] = [
  { title: 'MPU6050 motion sensor', note: 'I2C bus 1 (Wire1), address 0x68', pins: [['VCC', '3.3V', 'Power'], ['GND', 'GND', 'Ground'], ['SDA', 'GPIO 18', 'Data'], ['SCL', 'GPIO 19', 'Clock'], ['AD0', 'GND', 'Sets the address']] },
  { title: 'SSD1306 0.96" screen', note: 'I2C bus 0 (Wire), address 0x3C', pins: [['VCC', '3.3V', 'Power'], ['GND', 'GND', 'Ground'], ['SDA', 'GPIO 21', 'Data'], ['SCL', 'GPIO 22', 'Clock']] },
  { title: 'Light sensor (LDR)', note: 'Voltage divider, read on ADC1', pins: [['LDR leg 1', '3.3V', 'Power'], ['LDR leg 2', 'GPIO 34', 'Signal'], ['10 kΩ resistor', 'GPIO 34 to GND', 'Completes the divider']] },
  { title: 'Vibration motor', note: 'Switched by an NPN transistor (2N2222 or BC547)', pins: [['Base', 'GPIO 25 through 1 kΩ', 'On/off signal'], ['Emitter', 'GND', 'Ground'], ['Collector', 'Motor −', 'Switches the motor'], ['Motor +', '3.3V', 'Power'], ['1N4148 diode', 'Across the motor, stripe to +', 'Absorbs voltage spikes']] },
];

export function FirmwareTab({ deviceKey, newKey, onNewKey }: { deviceKey: DeviceKey | null; newKey: string | null; onNewKey: (key: string) => void }) {
  const [view, setView] = useState<View>('code');
  const { busy, result, run } = useAction();
  const client = useClient();
  const makeKey = () => run(async () => onNewKey(await client.newDeviceKey()));

  const code = sketch
    .replace('https://YOUR_PROJECT.supabase.co', cloudUrl)
    .replace('YOUR_PUBLISHABLE_KEY', cloudKey)
    .replace('YOUR_CUBE_KEY', newKey ?? 'YOUR_CUBE_KEY');
  const curl = `curl -X POST '${cloudUrl}/rest/v1/rpc/device_report' \\
  -H 'Content-Type: application/json' \\
  -H 'apikey: ${cloudKey}' \\
  -d '{"p_key":"${newKey ?? 'YOUR_CUBE_KEY'}","p_report":{"face":"RIGHT","raw":[1,0,0],"filtered":[1,0,0],"lux":280,"rssi":-58}}'`;

  return (
    <div className="space-y-5">
      <Panel
        title="Cube key"
        hint="Your cube uses this instead of your password. Keep it secret: anyone who has it can report as your cube."
        actions={
          deviceKey
            ? <ConfirmButton disabled={busy} label="Replace key" confirm="Disconnect the old key?" onConfirm={makeKey} />
            : <Button kind="primary" disabled={busy} onClick={makeKey}>Create cube key</Button>
        }
      >
        <div className="space-y-2 text-sm text-dim">
          {newKey ? (
            <>
              <p className="rounded-lg border border-line bg-well p-3 font-mono break-all text-ink">{newKey}</p>
              <p>It's already filled in below. Copy the sketch now, because the key can't be shown again after you close this page.</p>
            </>
          ) : deviceKey ? (
            <p>You have a key ending in <span className="font-mono text-ink">{deviceKey.hint}</span>, made on {new Date(deviceKey.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}. If you've lost it, replace it and upload the sketch again.</p>
          ) : (
            <p>You don't have a key yet. Create one to connect a real cube.</p>
          )}
          {result && <Message result={result} />}
        </div>
      </Panel>
      <div className="flex"><Segmented label="Section" value={view} options={VIEWS} onChange={setView} /></div>

      {view === 'code' && (
        <Panel
          title="ESP32 sketch"
          hint={newKey ? 'The cloud address and your cube key are filled in. Add your Wi-Fi name and password before uploading.' : 'The cloud address is filled in. Create or replace your cube key above to fill that in too.'}
          actions={<CopyButton text={code} label="Copy sketch" />}
        >
          <Code text={code} label="ESP32 sketch" />
        </Panel>
      )}

      {view === 'wiring' && (
        <div className="grid gap-5 lg:grid-cols-2">
          {WIRING.map(({ title, note, pins }) => (
            <Panel key={title} title={title} hint={note}>
              <table className="w-full text-sm">
                <thead className="sr-only"><tr><th>Part</th><th>Connects to</th><th>Purpose</th></tr></thead>
                <tbody>
                  {pins.map(([part, to, purpose]) => (
                    <tr key={part} className="border-t border-line">
                      <th scope="row" className="py-2.5 pr-3 text-left font-normal text-dim">{part}</th>
                      <td className="py-2.5 pr-3 font-mono">{to}</td>
                      <td className="py-2.5 text-right text-faint">{purpose}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          ))}
          <p className="text-sm text-dim lg:col-span-2">
            Mount the MPU6050 flat, with its printed X arrow towards the cube's right side and Y towards the back. If yours sits differently, change the mapping on the Calibration tab.
          </p>
        </div>
      )}

      {view === 'flash' && (
        <Panel title="Upload steps">
          <ol className="list-decimal space-y-4 pl-5 text-sm text-dim marker:text-faint [&_b]:font-medium [&_b]:text-ink">
            <li>In Arduino IDE 2, open <b>Tools › Board › Boards Manager</b> and install <b>esp32</b> by Espressif Systems, version 4 or newer.</li>
            <li>Open <b>Library Manager</b> and install <b>Adafruit SSD1306</b> (choose Install All) and <b>ArduinoJson</b> version 7.</li>
            <li>Create a new sketch and paste in the code from the Sketch section. Fill in your Wi-Fi name and password. The ESP32 only joins 2.4 GHz networks.</li>
            <li>Choose the board <b>ESP32 Dev Module</b> and its USB port, then press <b>Upload</b>. If it stays on "Connecting…", hold the <b>BOOT</b> button.</li>
            <li>Within a few seconds the badge at the top of this page changes to "Cube connected".</li>
            <li>If nothing connects, open the Serial Monitor at 115200 baud. Wi-Fi with a login page or a personal username won't work with this sketch; a phone hotspot gets round that.</li>
          </ol>
        </Panel>
      )}

      {view === 'test' && (
        <Panel
          title="Pretend to be the cube"
          hint="Paste this into a terminal to send one reading. The dashboard switches from the simulator to the cube, then shows it as offline after 25 seconds."
          actions={<CopyButton text={curl} label="Copy command" />}
        >
          <Code text={curl} label="Test command" />
        </Panel>
      )}
    </div>
  );
}
