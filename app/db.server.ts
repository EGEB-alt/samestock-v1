import { PrismaClient } from "@prisma/client";

declare global {
  var __prisma: PrismaClient;
}

if (!global.__prisma) {
  global.__prisma = new PrismaClient();
}
const prisma = global.__prisma;

export default prisma;
