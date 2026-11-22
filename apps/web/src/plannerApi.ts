import { analyzePlanner, type PlannerBusinessId, type PlannerResult, type PlannerScale, type PlannerZoneId, type Position } from "@skeptik/core"

export type PlannerRequest = {
  description: string
  zoneId: PlannerZoneId
  point: Position
  scaleKm: PlannerScale
  businessTypeId?: PlannerBusinessId
}

export class PlannerRequestError extends Error {
  constructor(message: string, readonly code?: "choose-business-type" | "clarify-business") {
    super(message)
  }
}

const isStatic = import.meta.env.MODE === "pages"

function isPlannerResult(value: unknown, input: PlannerRequest): value is PlannerResult {
  if (!value || typeof value !== "object") return false
  const result = value as Partial<PlannerResult>
  return result.zoneId === input.zoneId && result.scaleKm === input.scaleKm &&
    result.point?.[0] === input.point[0] && result.point?.[1] === input.point[1] &&
    typeof result.businessLabel === "string" &&
    Array.isArray(result.factors) && Array.isArray(result.sources) && Array.isArray(result.events) &&
    Array.isArray(result.layers) && Array.isArray(result.forecasts)
}

export async function requestPlanner(input: PlannerRequest, signal: AbortSignal): Promise<{ result: PlannerResult; mode: "server" | "offline" }> {
  if (!isStatic) {
    try {
      const response = await fetch("/api/planner/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)]),
      })
      const payload: unknown = await response.json()
      if (response.ok && isPlannerResult(payload, input)) return { result: payload, mode: "server" }

      if (response.status >= 400 && response.status < 500 && response.status !== 404 && response.status !== 429) {
        const issue = payload as { error?: unknown; code?: unknown; question?: unknown } | null
        const message = typeof issue?.question === "string" ? issue.question : issue?.error
        throw new PlannerRequestError(
          typeof message === "string" ? message : "Проверьте введённые данные и повторите анализ.",
          issue?.code === "choose-business-type" || issue?.code === "clarify-business" ? issue.code : undefined,
        )
      }
    } catch (error) {
      if (signal.aborted || error instanceof PlannerRequestError) throw error
    }
  }

  if (!input.businessTypeId) {
    throw new PlannerRequestError("Для расчёта на сохранённых данных выберите тип бизнеса вручную.", "choose-business-type")
  }
  const result = await analyzePlanner({
    zoneId: input.zoneId,
    point: input.point,
    scaleKm: input.scaleKm,
    businessTypeId: input.businessTypeId,
  })
  return { result, mode: "offline" }
}
