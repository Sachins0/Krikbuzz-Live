import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FanChatPanel } from "../components/FanChatPanel";
import { AskTheMatchPanel } from "../components/AskTheMatchPanel";
import { BallByBallFeed } from "../components/BallByBallFeed";
import { LeaderboardPanel } from "../components/LeaderboardPanel";
import { SimulatorNotice } from "../components/SimulatorNotice";

describe("UI component states & safety", () => {
  it("shows empty and loading states in BallByBallFeed", () => {
    const { rerender } = render(<BallByBallFeed balls={[]} loading={true} />);
    expect(screen.getByLabelText(/loading ball by ball/i)).toBeInTheDocument();

    rerender(<BallByBallFeed balls={[]} loading={false} />);
    expect(screen.getByText(/waiting for the first delivery/i)).toBeInTheDocument();
  });

  it("renders chat messages safely as plain text (XSS protection)", () => {
    const xssPayload = `<script>alert("xss")</script><b>Go MST!</b>`;
    render(
      <FanChatPanel
        matchId="demo"
        messages={[
          {
            id: "m1",
            matchId: "demo",
            userId: "u1",
            userName: "Fan",
            text: xssPayload,
            moderationMode: "fallback",
            createdAt: new Date().toISOString(),
          },
        ]}
        user={null}
        onMessageSent={vi.fn()}
        onOpenAuth={vi.fn()}
      />,
    );
    expect(screen.getByText(xssPayload)).toBeInTheDocument();
    expect(document.querySelector("script")).toBeNull();
  });

  it("shows empty leaderboard state", () => {
    render(<LeaderboardPanel entries={[]} currentUser={null} loading={false} />);
    expect(screen.getByText(/no scored predictions yet/i)).toBeInTheDocument();
  });

  it("handles unsupported Voice Ask gracefully with helpful message", () => {
    render(<AskTheMatchPanel matchId="demo" />);
    const micBtn = screen.getByRole("button", { name: /ask by voice/i });
    fireEvent.click(micBtn);
    expect(screen.getByText(/not supported in this browser/i)).toBeInTheDocument();
  });

  it("explains the paused simulator and lets a visitor open admin sign-in", () => {
    const onOpenAuth = vi.fn();
    render(<SimulatorNotice isAdmin={false} onOpenAuth={onOpenAuth} />);

    expect(screen.getByText(/off by default in production/i)).toBeInTheDocument();
    expect(screen.getByText(/why is LLM ball commentary off/i)).toBeInTheDocument();
    expect(screen.getByText(/limited provider quotas and hit rate limits/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /sign in as admin/i }));
    expect(onOpenAuth).toHaveBeenCalledOnce();
  });
});
