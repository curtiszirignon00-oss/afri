import './timezone'; // GMT aussi pour les scripts lancés hors serveur (tsx, ts-node)
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export default prisma;
