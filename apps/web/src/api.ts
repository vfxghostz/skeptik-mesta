import { assessScenario, scenarioCase, type Assessment, type ScenarioKey } from "@skeptik/core"
import { useEffect, useState } from "react"

type AssessmentMode = "checking" | "server" | "offline"
export const isStaticDemo = import.meta.env.MODE === "pages"

type AssessmentReply = {
  scenario: ScenarioKey
  maxExtraMeters: number
  result: Assessment | null
}

function isAssessment(value: unknown, scenario: ScenarioKey, maxExtraMeters: number): value is Assessment {
  if (!value || typeof value !== "object") return false
  const result = value as Partial<Assessment>
  return result.scenario === scenario &&
    result.maxExtraMeters === maxExtraMeters &&
    ["pass", "fail", "needs-check"].some(status => status === result.status) &&
    typeof result.title === "string" &&
    typeof result.summary === "string" &&
    [result.distanceMeters, result.baselineDistanceMeters, result.extraMeters].every(value => value === null || Number.isFinite(value)) &&
    Array.isArray(result.criteria) &&
    result.criteria.every(item => item && typeof item.id === "string" && typeof item.label === "string" && typeof item.summary === "string") &&
    (result.route === null || (result.route?.type === "LineString" && Array.isArray(result.route.coordinates)))
}

export function useAssessment(scenario: ScenarioKey, maxExtraMeters: number): {
  result: Assessment
  mode: AssessmentMode
} {
  const [reply, setReply] = useState<AssessmentReply | null>(null)
  const current = reply?.scenario === scenario && reply.maxExtraMeters === maxExtraMeters ? reply : null

  useEffect(() => {
    if (isStaticDemo) return
    const request = new AbortController()
    const timer = window.setTimeout(async () => {
      let result: Assessment | null = null
      try {
        const response = await fetch("/api/assess", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ caseId: scenarioCase.id, scenario, maxExtraMeters }),
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(2_000)]),
        })
        const payload: unknown = response.ok ? await response.json() : null
        if (isAssessment(payload, scenario, maxExtraMeters)) result = payload
      } catch {
        // The same calculation is available from the bundled case below.
      }
      if (!request.signal.aborted) setReply({ scenario, maxExtraMeters, result })
    }, 130)
    return () => {
      window.clearTimeout(timer)
      request.abort()
    }
  }, [scenario, maxExtraMeters])

  return {
    result: current?.result ?? assessScenario({ scenario, maxExtraMeters }),
    mode: current?.result ? "server" : current || isStaticDemo ? "offline" : "checking",
  }
}
