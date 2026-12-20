import { publishAdminLiveEvent } from "@/lib/liveEvents";
import { prisma } from "@/lib/prisma";

export interface AdvanceMealStatesResult {
  lockedCount: number;
  servingCount: number;
  closedCount: number;
  chargesCreated: number;
  rebatesCreated: number;
}

// Advances all meals through OPEN -> LOCKED -> SERVING -> CLOSED using conditional
// UTC_TIMESTAMP() updates so repeated runs are idempotent. When a meal moves to LOCKED,
// creates MEAL_CHARGE entries for OPTED_IN bookings and REBATE entries for OPTED_OUT
// bookings inside the same transaction using INSERT IGNORE + UNIQUE (userId, mealId, type).
// Students with no Booking row for the meal receive neither a charge nor a rebate.
export async function advanceMealStates(): Promise<AdvanceMealStatesResult> {
  const result = await prisma.$transaction(async (tx) => {
    // Lock OPEN meals ready to transition so concurrent runs cannot double-process them.
    const mealsToLock = await tx.$queryRaw<Array<{ id: number }>>`
      SELECT \`id\`
      FROM \`Meal\`
      WHERE \`state\` = 'OPEN'
        AND \`cutoffAt\` <= UTC_TIMESTAMP()
      FOR UPDATE
    `;

    const lockedCount = await tx.$executeRaw`
      UPDATE \`Meal\`
      SET \`state\` = 'LOCKED'
      WHERE \`state\` = 'OPEN'
        AND \`cutoffAt\` <= UTC_TIMESTAMP()
    `;

    let chargesCreated = 0;
    let rebatesCreated = 0;

    for (const meal of mealsToLock) {
      const insertedCharges = await tx.$executeRaw`
        INSERT IGNORE INTO \`LedgerEntry\` (\`userId\`, \`mealId\`, \`type\`, \`amountPaise\`, \`createdAt\`)
        SELECT b.\`userId\`, m.\`id\`, 'MEAL_CHARGE', m.\`pricePaise\`, UTC_TIMESTAMP(3)
        FROM \`Booking\` b
        INNER JOIN \`Meal\` m ON m.\`id\` = b.\`mealId\`
        WHERE b.\`mealId\` = ${meal.id}
          AND b.\`status\` = 'OPTED_IN'
      `;
      chargesCreated += insertedCharges;

      const insertedRebates = await tx.$executeRaw`
        INSERT IGNORE INTO \`LedgerEntry\` (\`userId\`, \`mealId\`, \`type\`, \`amountPaise\`, \`createdAt\`)
        SELECT b.\`userId\`, m.\`id\`, 'REBATE', m.\`pricePaise\`, UTC_TIMESTAMP(3)
        FROM \`Booking\` b
        INNER JOIN \`Meal\` m ON m.\`id\` = b.\`mealId\`
        WHERE b.\`mealId\` = ${meal.id}
          AND b.\`status\` = 'OPTED_OUT'
      `;
      rebatesCreated += insertedRebates;
    }

    const servingCount = await tx.$executeRaw`
      UPDATE \`Meal\`
      SET \`state\` = 'SERVING'
      WHERE \`state\` = 'LOCKED'
        AND \`serveStartAt\` <= UTC_TIMESTAMP()
    `;

    const closedCount = await tx.$executeRaw`
      UPDATE \`Meal\`
      SET \`state\` = 'CLOSED'
      WHERE \`state\` = 'SERVING'
        AND \`serveEndAt\` <= UTC_TIMESTAMP()
    `;

    return {
      lockedCount,
      servingCount,
      closedCount,
      chargesCreated,
      rebatesCreated,
    };
  });

  if (
    result.lockedCount > 0 ||
    result.servingCount > 0 ||
    result.closedCount > 0
  ) {
    publishAdminLiveEvent({
      type: "mealState",
      lockedCount: result.lockedCount,
      servingCount: result.servingCount,
      closedCount: result.closedCount,
    });
  }

  return result;
}
