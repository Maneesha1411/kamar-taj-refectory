-- Prisma migrate dev needs to create a temporary "shadow database"
-- to detect schema drift, so the app user needs CREATE privileges (local dev only).
GRANT ALL PRIVILEGES ON *.* TO 'refectory'@'%';
FLUSH PRIVILEGES;