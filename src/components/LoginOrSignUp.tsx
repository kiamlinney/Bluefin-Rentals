import { useState } from "react";
import { cn } from "@/lib/utils.ts";
import { LoginForm } from "./LoginForm";
import { SignUpForm } from "./SignUpForm";
import { ForgotPasswordForm } from "./ForgotPasswordForm";

type Mode = "sign-up" | "log-in" | "forgot";

// Sign up, log in, or ask for a password reset, in one card. The email typed
// in one form carries to the others, so switching doesn't make anyone retype it.
//
// `embedded` is checkout's version, under its own "Almost there" heading and
// beside the trip; `standalone` is /login and the other pages behind sign-in.
export const LoginOrSignUp = ({
    redirect,
    variant = "standalone",
}: {
    redirect?: string;
    variant?: "standalone" | "embedded";
}) => {
    const [mode, setMode] = useState<Mode>("sign-up");
    const [email, setEmail] = useState("");

    const card = (
        <div className="bg-surface border border-line rounded-2xl p-5 sm:p-6">
            {mode !== "forgot" && (
                // Two tabs rather than a link at the bottom, so a returning
                // guest sees "Log in" before typing into the sign-up form.
                <div role="tablist" aria-label="Account" className="grid grid-cols-2 gap-1 rounded-full bg-subtle p-1 mb-6">
                    {([["sign-up", "Create account"], ["log-in", "Log in"]] as const).map(([id, label]) => (
                        <button
                            key={id}
                            type="button"
                            role="tab"
                            aria-selected={mode === id}
                            onClick={() => setMode(id)}
                            className={cn(
                                "rounded-full py-2 text-sm font-medium transition-colors cursor-pointer",
                                mode === id ? "bg-surface text-ink ring-1 ring-line" : "text-muted hover:text-ink",
                            )}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            )}

            {mode === "sign-up" && <SignUpForm redirect={redirect} email={email} onEmailChange={setEmail} />}
            {mode === "log-in" && (
                <LoginForm
                    redirect={redirect}
                    email={email}
                    onEmailChange={setEmail}
                    onForgotPassword={() => setMode("forgot")}
                />
            )}
            {mode === "forgot" && (
                <ForgotPasswordForm
                    redirect={redirect}
                    email={email}
                    onEmailChange={setEmail}
                    onBack={() => setMode("log-in")}
                />
            )}
        </div>
    );

    if (variant === "embedded") return <div className="max-w-lg">{card}</div>;
    return <div className="max-w-md mx-auto px-4 py-12">{card}</div>;
};
