import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePnrText } from './pnrParser';

test('parsePnrText extracts structured multi-leg segments, times, cabin class, and SSR DOCS passports', () => {
  const gdsBlock = `
    PNR: ABC987
    1.HASSAN/OMAR MR  2.HASSAN/LAYLA MRS
    EK 944 J 12JAN BGWDXB HK2 0330 0715
    EK 001 C 12JAN DXBLHR HK2 0945 1410
    SSR DOCS EK HK1 P/IRQ/A4421980/IRQ/05MAR88/M/20AUG30/HASSAN/OMAR
  `;

  const parsed = parsePnrText(gdsBlock, 2027);
  assert.equal(parsed.pnrReference, 'ABC987');
  assert.equal(parsed.carrierOrHotel, 'طيران الإمارات');
  assert.equal(parsed.destination, 'BGW → DXB → LHR');
  assert.equal(parsed.travelDate, '2027-01-12');
  assert.equal(parsed.flightNumber, 'EK 944');
  assert.equal(parsed.departureTime, '03:30');
  assert.equal(parsed.arrivalTime, '07:15');
  assert.equal(parsed.cabinClass, 'BUSINESS');
  assert.equal(parsed.segments.length, 2);
  assert.equal(parsed.segments[0].origin, 'BGW');
  assert.equal(parsed.segments[0].destination, 'DXB');
  assert.equal(parsed.segments[1].flightNumber, 'EK 001');
  assert.equal(parsed.segments[1].departureTime, '09:45');
  assert.equal(parsed.segments[1].arrivalTime, '14:10');
  assert.equal(parsed.passengers.length, 2);
  assert.equal(parsed.passengers[0].passportNumber, 'A4421980');
});
