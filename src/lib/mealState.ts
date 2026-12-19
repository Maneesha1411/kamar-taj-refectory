import { prisma } from "@/lib/prisma";

export interface AdvanceMealStatesResult {
  lockedCount: number;
  servingCount: number;
  closedCount: number;
  chargesCreated: number;
}

// Advances all meals through OPEN -> LOCKED -> SERVING -> CLOSED using conditional
// UTC_TIMESTAMP() updates so repeated runs are idempotent, and creates MEAL_CHARGE
// ledger entries for every OPTED_IN booking when a meal transitions to LOCKED.
export async function advanceMealStates(): Promise<AdvanceMealStatesResult> {
  return prisma.$transaction(async (tx) => {
    // Lock OPEN meals ready to transition so concurrent runs cannot double-charge.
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

    for (const meal of mealsToLock) {
      const inserted = await tx.$executeRaw`
        INSERT INTO \`LedgerEntry\` (\`userId\`, \`mealId\`, \`type\`, \`amountPaise\`, \`createdAt\`)
        SELECT b.\`userId\`, m.\`id\`, 'MEAL_CHARGE', m.\`pricePaise\`, UTC_TIMESTAMP(3)
        FROM \`Booking\` b
        INNER JOIN \`Meal\` m ON m.\`id\` = b.\`mealId\`
        WHERE b.\`mealId\` = ${meal.id}
          AND b.\`status\` = 'OPTED_IN'
          AND NOT EXISTS (
            SELECT 1
            FROM \`LedgerEntry\` le
            WHERE le.\`userId\` = b.\`userId\`
              AND le.\`mealId\` = b.\`mealId\`
              AND le.\`type\` = 'MEAL_CHARGE'
          )
      `;
      chargesCreated += inserted;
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
    };
  });
}
