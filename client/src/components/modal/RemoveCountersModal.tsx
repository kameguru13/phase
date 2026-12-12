import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  HIDDEN_CARD_NAME,
  type CounterCostChoice,
  type ObjectId,
  type WaitingFor,
} from "../../adapter/types.ts";
import { dispatchInteraction } from "../../game/dispatch.ts";
import { useGameDispatch } from "../../hooks/useGameDispatch.ts";
import { useInspectHoverProps } from "../../hooks/useInspectHoverProps.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { formatCounterType } from "../../viewmodel/cardProps.ts";
import { getAmountAssignmentView } from "../../viewmodel/gameStateView.ts";
import { CancelButton, ChoiceOverlay, ConfirmButton } from "./ChoiceOverlay.tsx";
import { StepperRow } from "./StepperRow.tsx";

type RemovalData = Extract<WaitingFor, { type: "RemoveCountersChoice" }>["data"];

interface RemovalRow {
  key: string;
  objectId?: ObjectId;
  name: string;
  counterType: string;
  max: number;
}

export function RemoveCountersModal({ data }: { data: RemovalData }) {
  const dispatch = useGameDispatch();
  const viewerInteraction = useGameStore((s) => s.viewerInteraction);
  const objects = useGameStore((s) => s.gameState?.objects);
  const assignment = getAmountAssignmentView(viewerInteraction);

  if (assignment) {
    const { interactionId, maxTotal, declineChoice, rows } = assignment;
    const removalRows: RemovalRow[] = rows.flatMap(({ choiceId, max, object, counter }) => {
      if (!counter) return [];
      return [{
        key: choiceId,
        objectId: object && Number(object.reference),
        name: object ? (object.name ?? `#${object.reference}`) : HIDDEN_CARD_NAME,
        counterType: counter.counterType,
        max,
      }];
    });
    return (
      <RemovalStepper
        key={interactionId}
        rows={removalRows}
        maxTotal={maxTotal}
        onRemove={(amounts) => {
          const assignments = rows.flatMap(({ choiceId }) => {
            const amount = amounts[choiceId] ?? 0;
            return amount > 0 ? [{ choiceId, amount }] : [];
          });
          return dispatchInteraction({
            interactionId,
            response: { type: "assignAmounts", data: { assignments } },
          });
        }}
        onDecline={declineChoice
          ? () => dispatchInteraction({
              interactionId,
              response: { type: "choose", data: { choiceId: declineChoice } },
            })
          : undefined}
      />
    );
  }

  const budgets = data.available.flatMap(({ object_id, counters }) =>
    counters.map(([counter_type, max]) => ({
      key: JSON.stringify([object_id, counter_type]),
      objectId: object_id,
      name: objects?.[object_id]?.name ?? `#${object_id}`,
      counterType: counter_type,
      max,
    })),
  );
  return (
    <RemovalStepper
      rows={budgets}
      maxTotal={data.max_total ?? undefined}
      onDecline={data.optionality === "Optional"
        ? () => dispatch({
            type: "ChooseCountersToRemove",
            data: { response: { type: "Decline" } },
          })
        : undefined}
      onRemove={(amounts) => {
        const rows: CounterCostChoice[] = budgets.flatMap(({ key, objectId, counterType }) => {
          const count = amounts[key] ?? 0;
          return count > 0 ? [{ object_id: objectId, counter_type: counterType, count }] : [];
        });
        return dispatch({
          type: "ChooseCountersToRemove",
          data: { response: { type: "Remove", rows } },
        });
      }}
    />
  );
}

function RemovalStepper({
  rows,
  maxTotal,
  onRemove,
  onDecline,
}: {
  rows: RemovalRow[];
  maxTotal?: number;
  onRemove: (amounts: Record<string, number>) => Promise<unknown>;
  onDecline?: () => Promise<unknown>;
}) {
  const { t } = useTranslation("game");
  const hoverProps = useInspectHoverProps();
  const [amounts, setAmounts] = useState<Record<string, number>>({});
  const remaining = maxTotal === undefined
    ? undefined
    : maxTotal - rows.reduce((sum, { key }) => sum + (amounts[key] ?? 0), 0);
  const exceedsBounds = (remaining !== undefined && remaining < 0) || rows.some(({ key, max }) => (amounts[key] ?? 0) > max);

  function changeAmount(row: RemovalRow, delta: number) {
    setAmounts((current) => {
      const amount = current[row.key] ?? 0;
      let maximum = row.max;
      if (maxTotal !== undefined) {
        const selectedTotal = rows.reduce((sum, { key }) => sum + (current[key] ?? 0), 0);
        maximum = Math.min(maximum, maxTotal - selectedTotal + amount);
      }
      const next = Math.max(0, Math.min(amount + delta, maximum));
      return { ...current, [row.key]: next };
    });
  }

  return (
    <ChoiceOverlay
      title={t("counterRemoval.title")}
      subtitle={remaining === undefined ? undefined : t("counterRemoval.remaining", { remaining })}
      footer={
        <div className={onDecline ? "mx-auto grid w-full max-w-lg grid-cols-2 gap-2" : undefined}>
          {onDecline && (
            <CancelButton
              label={t("counterRemoval.decline")}
              onClick={() => {
                void onDecline().catch(() => undefined);
              }}
            />
          )}
          <ConfirmButton
            label={t("counterRemoval.removeLabel")}
            disabled={exceedsBounds}
            onClick={() => {
              void onRemove(amounts).catch(() => undefined);
            }}
          />
        </div>
      }
    >
      <div className="mb-4 space-y-2">
        {rows.map((row) => {
          const amount = amounts[row.key] ?? 0;
          return (
            <StepperRow
              key={row.key}
              hoverProps={row.objectId === undefined ? undefined : hoverProps(row.objectId)}
              value={amount}
              decrementLabel="-"
              incrementLabel="+"
              onDecrement={() => changeAmount(row, -1)}
              onIncrement={() => changeAmount(row, 1)}
              decrementDisabled={amount === 0}
              incrementDisabled={amount >= row.max || (remaining !== undefined && remaining <= 0)}
            >
              <span className="text-sm font-medium text-gray-200">{row.name}</span>
              <span className="text-xs text-gray-400">{formatCounterType(row.counterType)}</span>
            </StepperRow>
          );
        })}
      </div>
    </ChoiceOverlay>
  );
}
