import { beforeEach, describe, expect, it, vi } from "vitest";

const rpcMock = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpcMock(...args),
  },
}));

import {
  claimAnonymousProgress,
  clearVisitor,
  readVisitor,
  saveVisitor,
  type VisitorCreds,
} from "@/lib/visitor";

const CREDS: VisitorCreds = {
  visitor_id: "11111111-1111-1111-1111-111111111111",
  secret: "a".repeat(64),
};

describe("migração e limpeza de progresso anônimo", () => {
  beforeEach(() => {
    rpcMock.mockReset();
    localStorage.clear();
    clearVisitor();
  });

  it("apaga as credenciais anônimas do localStorage e do cookie", () => {
    saveVisitor(CREDS);
    expect(readVisitor()).toEqual(CREDS);
    clearVisitor();
    expect(readVisitor()).toBeNull();
  });

  it("não chama o banco quando não há progresso anônimo salvo", async () => {
    const res = await claimAnonymousProgress();
    expect(res).toBeNull();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("transfere, credita e remove o identificador anônimo quando retired=true", async () => {
    saveVisitor(CREDS);
    rpcMock.mockResolvedValueOnce({
      data: { linked: true, claimed_sessions: 2, credited_sessions: 1, credited_xp: 45, retired: true },
      error: null,
    });

    const res = await claimAnonymousProgress();
    expect(rpcMock).toHaveBeenCalledWith("claim_visitor", {
      p_visitor: CREDS.visitor_id,
      p_secret: CREDS.secret,
    });
    expect(res?.credited_xp).toBe(45);
    expect(readVisitor()).toBeNull();
  });

  it("mantém o identificador local enquanto houver sessão ativa (retired=false)", async () => {
    saveVisitor(CREDS);
    rpcMock.mockResolvedValueOnce({
      data: { linked: true, claimed_sessions: 1, credited_sessions: 0, credited_xp: 0, retired: false },
      error: null,
    });

    const res = await claimAnonymousProgress();
    expect(res?.retired).toBe(false);
    expect(readVisitor()).toEqual(CREDS);
  });

  it("remove o identificador local quando o banco rejeita com INVALID_VISITOR ou ALREADY_LINKED", async () => {
    saveVisitor(CREDS);
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: "ALREADY_LINKED" },
    });

    const res = await claimAnonymousProgress();
    expect(res).toBeNull();
    expect(readVisitor()).toBeNull();
  });
});