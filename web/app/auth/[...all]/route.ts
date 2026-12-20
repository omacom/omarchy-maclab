import type { NextRequest } from "next/server";
import { handle } from "@/lib/auth/handler";

// Sign-in's routes (lib/auth/handler.ts). Each request is answered as it
// comes: nothing here is made ahead or kept.
export const dynamic = "force-dynamic";

const answer = (request: NextRequest) => handle(request, request.nextUrl.pathname.slice("/auth".length));

export const GET = answer;
export const POST = answer;
