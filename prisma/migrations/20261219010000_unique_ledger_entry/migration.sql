-- CreateIndex
CREATE UNIQUE INDEX `LedgerEntry_userId_mealId_type_key` ON `LedgerEntry`(`userId`, `mealId`, `type`);
