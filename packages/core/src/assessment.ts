import { caseGraphs, caseRouteNodes, scenarioCase } from './case.js';
import { findRoute } from './routing.js';
import type { Assessment, AssessmentInput } from './types.js';

const baselineRoute = findRoute(caseGraphs.baseline, caseRouteNodes.start, caseRouteNodes.end);
const worksRoute = findRoute(caseGraphs.works, caseRouteNodes.start, caseRouteNodes.end);

export function assessScenario({ scenario, maxExtraMeters = scenarioCase.defaultMaxExtraMeters }: AssessmentInput): Assessment {
  const route = scenario === 'baseline' ? baselineRoute : worksRoute;
  const distanceMeters = route?.distanceMeters ?? null;
  const baselineDistanceMeters = baselineRoute?.distanceMeters ?? null;
  const extraMeters = distanceMeters !== null && baselineDistanceMeters !== null
    ? distanceMeters - baselineDistanceMeters
    : null;
  const status = extraMeters === null ? 'needs-check' : extraMeters > maxExtraMeters ? 'fail' : 'pass';

  const copy = {
    'needs-check': {
      title: 'Доступность нужно проверить',
      summary: 'В расчётной схеме не найден маршрут. Проверьте доступ к входу на месте.',
    },
    fail: {
      title: 'Объезд длиннее допустимого',
      summary: 'Расчётный объезд превышает выбранный порог удлинения заезда.',
    },
    pass: {
      title: scenario === 'baseline' ? 'Прямой заезд укладывается в порог' : 'Объезд укладывается в порог',
      summary: scenario === 'baseline'
        ? 'Сценарий до введения ограничения. Длина этого заезда служит точкой сравнения.'
        : 'Расчётное удлинение укладывается в заданный порог. Доступ к двери стоит проверить на месте.',
    },
  }[status];

  return {
    scenario,
    maxExtraMeters,
    status,
    distanceMeters,
    baselineDistanceMeters,
    extraMeters,
    route: route?.geometry ?? null,
    ...copy,
    criteria: [
      {
        id: 'drive-access',
        label: 'Подъезд на машине',
        status,
        value: extraMeters === null ? 'Нет расчёта' : `${extraMeters > 0 ? '+' : ''}${extraMeters} м`,
        summary: copy.summary,
      },
      {
        id: 'entrance-access',
        label: 'Доступ к входу',
        status: 'needs-check',
        value: 'Проверить вход',
        summary: 'Уточните разрешённый поворот и место для остановки у выбранной двери.',
      },
      {
        id: 'traffic',
        label: 'Поток по времени суток',
        status: 'needs-check',
        value: 'Нужны замеры',
        summary: 'Дистанция считается по карте. Поток машин и пешеходов в выбранные часы требует наблюдений.',
      },
    ],
  };
}
