import { describe, expect, test } from 'vitest'
import { DEFAULT_THERMAL } from './defaults'
import { heatOutput, logMeanOverTemperature } from './heat'

describe('logMeanOverTemperature', () => {
  test('sits just below the arithmetic mean over-temperature', () => {
    // 40/30 flow/return into a 20 °C room: arithmetic mean is 15 K.
    const deltaH = logMeanOverTemperature(40, 30, 20)
    expect(deltaH).toBeCloseTo(10 / Math.log(2), 6)
    expect(deltaH).toBeLessThan(15)
    expect(deltaH).toBeGreaterThan(14)
  })

  test('falls back to the plain difference at zero spread', () => {
    expect(logMeanOverTemperature(35, 35, 20)).toBeCloseTo(15, 9)
  })

  test('is zero when the water is not above room temperature', () => {
    expect(logMeanOverTemperature(20, 18, 20)).toBe(0)
    expect(logMeanOverTemperature(15, 12, 20)).toBe(0)
  })
})

describe('heatOutput', () => {
  const spacing = 0.15

  test('produces a plausible wall-heating output at 40/30/20', () => {
    const r = heatOutput(DEFAULT_THERMAL, spacing, false)
    // Wall heating at these temperatures lands in the 60–90 W/m² band.
    expect(r.specificOutput).toBeGreaterThan(50)
    expect(r.specificOutput).toBeLessThan(100)
  })

  test('surface stays comfortably below the 40 °C limit at design conditions', () => {
    const r = heatOutput(DEFAULT_THERMAL, spacing, false)
    expect(r.surfaceTemp).toBeGreaterThan(20)
    expect(r.surfaceTemp).toBeLessThan(40)
  })

  test('surface temperature is exactly what the film resistance carries', () => {
    const r = heatOutput(DEFAULT_THERMAL, spacing, false)
    expect(r.surfaceTemp).toBeCloseTo(
      DEFAULT_THERMAL.roomTemp + r.specificOutput / DEFAULT_THERMAL.surfaceCoefficient,
      9,
    )
  })

  test('wider spacing lowers the output', () => {
    const tight = heatOutput(DEFAULT_THERMAL, 0.1, false)
    const wide = heatOutput(DEFAULT_THERMAL, 0.3, false)
    expect(wide.specificOutput).toBeLessThan(tight.specificOutput)
  })

  test('a hotter flow raises the output', () => {
    const cool = heatOutput(DEFAULT_THERMAL, spacing, false)
    const hot = heatOutput({ ...DEFAULT_THERMAL, flowTemp: 50, returnTemp: 40 }, spacing, false)
    expect(hot.specificOutput).toBeGreaterThan(cool.specificOutput)
  })

  test('thicker plaster cover lowers the output', () => {
    const thin = heatOutput({ ...DEFAULT_THERMAL, coverThickness: 0.01 }, spacing, false)
    const thick = heatOutput({ ...DEFAULT_THERMAL, coverThickness: 0.04 }, spacing, false)
    expect(thick.specificOutput).toBeLessThan(thin.specificOutput)
  })

  test('an internal wall has no back loss, an external one does', () => {
    expect(heatOutput(DEFAULT_THERMAL, spacing, false).backLoss).toBe(0)
    expect(heatOutput(DEFAULT_THERMAL, spacing, true).backLoss).toBeGreaterThan(0)
  })

  test('better back insulation cuts the back loss', () => {
    const poor = heatOutput({ ...DEFAULT_THERMAL, backResistance: 0.8 }, spacing, true)
    const good = heatOutput({ ...DEFAULT_THERMAL, backResistance: 5 }, spacing, true)
    expect(good.backLoss).toBeLessThan(poor.backLoss)
  })

  test('back loss is a fraction of the useful output on an insulated wall', () => {
    const r = heatOutput(DEFAULT_THERMAL, spacing, true)
    expect(r.backLoss).toBeLessThan(r.specificOutput)
  })

  test('resistances sum to the reported total', () => {
    const { resistances: x } = heatOutput(DEFAULT_THERMAL, spacing, false)
    expect(x.spreading + x.pipeWall + x.cover + x.surface).toBeCloseTo(x.total, 12)
  })

  test('water at room temperature yields no output rather than NaN', () => {
    const r = heatOutput({ ...DEFAULT_THERMAL, flowTemp: 20, returnTemp: 20 }, spacing, false)
    expect(r.specificOutput).toBe(0)
    expect(r.surfaceTemp).toBe(DEFAULT_THERMAL.roomTemp)
  })
})
