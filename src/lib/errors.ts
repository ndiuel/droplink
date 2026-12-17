import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { ZodError } from "zod";

export type ErrorCode =
  | "BAD_REQUEST"
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CAMPAIGN_NOT_ACTIVE"
  | "CAMPAIGN_EXPIRED"
  | "CAMPAIGN_NOT_FUNDED"
  | "CAMPAIGN_FUNDED"
  | "SLOT_UNAVAILABLE"
  | "INSUFFICIENT_FUNDS"
  | "ALREADY_CLAIMED"
  | "INVOICE_ALREADY_USED"
  | "INVALID_INVOICE"
  | "INVOICE_EXPIRED"
  | "WRONG_AMOUNT"
  | "UNSUPPORTED_ASSET"
  | "NOT_ELIGIBLE"
  | "PAYMENT_FAILED"
  | "PAYMENT_PENDING"
  | "FIBER_UNAVAILABLE"
  | "CKB_UNAVAILABLE"
  | "SOCIAL_UNAVAILABLE"
  | "PROVIDER_NOT_CONFIGURED"
  | "DEMO_DISABLED"
  | "DEMO_LIMIT"
  | "DEMO_UNAVAILABLE"
  | "DEMO_PAYMENT_FAILED"
  | "INVALID_STATE"
  | "CONFLICT"
  | "INTERNAL_ERROR";

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly status: number = 400,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function errorPayload(err: unknown) {
  if (err instanceof AppError) {
    return {
      status: err.status,
      body: {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
      },
    };
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return {
      status: 400,
      body: {
        error: {
          code: "VALIDATION_ERROR" as ErrorCode,
          message: first ? `${first.path.join(".") || "Input"}: ${first.message}` : "Invalid input",
          details: { issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
        },
      },
    };
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      return {
        status: 409,
        body: { error: { code: "CONFLICT" as ErrorCode, message: "This record already exists." } },
      };
    }
  }
  console.error("[droplink] unexpected error:", err);
  return {
    status: 500,
    body: {
      error: {
        code: "INTERNAL_ERROR" as ErrorCode,
        message: "Something went wrong on our side. Please try again.",
      },
    },
  };
}

export function toNextErrorResponse(err: unknown): NextResponse {
  const { status, body } = errorPayload(err);
  return NextResponse.json(body, { status });
}

export function isPrismaUniqueError(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}
