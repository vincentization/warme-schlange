import type { HeatResult, ThermalParams } from './types'

/**
 * Logarithmic mean over-temperature between heating water and room, per
 * EN 1264-2. This is the driving temperature difference the standard uses for
 * design output, and it is always a little below the arithmetic mean.
 *
 * Falls back to the plain difference when flow and return are equal (the log
 * is undefined there) and returns 0 when the water is not above room
 * temperature, so a nonsensical input yields no output rather than a NaN.
 */
export function logMeanOverTemperature(
  flowTemp: number,
  returnTemp: number,
  roomTemp: number,
): number {
  const dFlow = flowTemp - roomTemp
  const dReturn = returnTemp - roomTemp
  if (dFlow <= 0 || dReturn <= 0) return 0
  if (Math.abs(dFlow - dReturn) < 1e-6) return dFlow
  return (flowTemp - returnTemp) / Math.log(dFlow / dReturn)
}

/**
 * Heat output of a wall heating surface, EN 1264 style.
 *
 * The model is the resistance chain the standard's `B` value is derived from,
 * evaluated directly instead of through the tabulated product form — which
 * keeps it readable and lets every input stay a panel field:
 *
 *   water → pipe wall → spreading through the plaster to a uniform plane
 *         → plaster cover → surface film → room
 *
 * The spreading term `T·ln(T/(π·da)) / (2π·λ)` is the standard fin
 * approximation for pipes embedded at spacing `T`; it is what makes output fall
 * off as the runs are spread further apart. Output is then simply the driving
 * temperature difference over the sum of the resistances.
 *
 * EN 1264 itself covers floors; walls differ only in the surface coefficient
 * (a vertical surface convects less than a floor), which is a parameter here.
 *
 * `spacing` is the pipe centre-to-centre distance in m. It lives in the layout
 * parameters rather than the thermal ones, so it is passed separately.
 */
export function heatOutput(
  params: ThermalParams,
  spacing: number,
  external: boolean,
): HeatResult {
  const {
    flowTemp,
    returnTemp,
    roomTemp,
    pipeOuterDiameter,
    pipeInnerDiameter,
    pipeConductivity,
    coverThickness,
    plasterConductivity,
    surfaceCoefficient,
    backResistance,
    backAmbientTemp,
  } = params

  const meanWaterTemp = (flowTemp + returnTemp) / 2
  const deltaH = logMeanOverTemperature(flowTemp, returnTemp, roomTemp)

  // Spreading resistance of pipes at spacing T embedded in the plaster. The log
  // is only meaningful once the spacing exceeds the pipe circumference; below
  // that the pipes are effectively a continuous plane and spreading vanishes.
  const ratio = spacing / (Math.PI * pipeOuterDiameter)
  const spreading =
    ratio > 1 ? (spacing * Math.log(ratio)) / (2 * Math.PI * plasterConductivity) : 0

  const pipeWall =
    pipeOuterDiameter > pipeInnerDiameter
      ? (spacing * Math.log(pipeOuterDiameter / pipeInnerDiameter)) /
        (2 * Math.PI * pipeConductivity)
      : 0

  const cover = coverThickness / plasterConductivity
  const surface = 1 / surfaceCoefficient
  const total = spreading + pipeWall + cover + surface

  const specificOutput = total > 0 ? deltaH / total : 0
  // Surface sits above room temperature by exactly what the film has to carry.
  const surfaceTemp = roomTemp + specificOutput * surface

  // Behind the pipe plane: through the wall build-up to the outside air. Only
  // an external wall loses anything worth counting.
  const backChain = backResistance + spreading + pipeWall
  const backLoss =
    external && backChain > 0 ? Math.max(0, (meanWaterTemp - backAmbientTemp) / backChain) : 0

  return {
    meanWaterTemp,
    deltaH,
    specificOutput,
    backLoss,
    surfaceTemp,
    resistances: { spreading, pipeWall, cover, surface, total },
  }
}
