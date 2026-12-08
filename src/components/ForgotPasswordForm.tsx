import { useState } from "react";
import { requestPasswordReset } from "@/lib/auth.ts";
import { FieldAlert } from "@/components/FieldAlert.tsx";
import { fieldInputClass, fieldLabelClass, stepButtonClass } from "@/components/checkout/field-styles.ts";
import { RESET_SENT } from "@/lib/auth-messages.ts";
import { cn } from "@/lib/utils.ts";
import { Busy } from "@/components/Spinner.tsx";

// "Forgot your password?": emails a link to /reset-password
// (password-reset.server.ts). It says the same thing whether or not the account
// exists, so it can't be used to find out who has one. `redirect` rides along
// in the link, so a guest who forgot at checkout lands back on their trip.
export function ForgotPasswordForm({
    redirect,
    email,
    onEmailChange,
    onBack,
}: {
    redirect?: string
    email: string
    onEmailChange: (email: string) => void
    onBack: () => void
}) {
    const [status, setStatus] = useState<"idle" | "loading" | "sent" | "error">("idle");

    const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setStatus("loading");
        try {
            await requestPasswordReset({ data: { identifier: email, next: redirect } });
            setStatus("sent");
        } catch {
            setStatus("error");
        }
    };

    return (
        <div>
            <h2 className="text-lg font-bold text-ink">Reset your password</h2>
            {status === "sent" ? (
                <p role="status" className="mt-2 text-sm text-muted">{RESET_SENT}</p>
            ) : (
                <form onSubmit={handleSubmit} className="mt-4 grid gap-4">
                    <p className="text-sm text-muted -mt-2">We'll email you a link to choose a new one.</p>
                    <div>
                        <label htmlFor="reset-email" className={fieldLabelClass}>Email</label>
                        <input
                            id="reset-email"
                            type="text"
                            inputMode="email"
                            autoComplete="username"
                            autoCapitalize="none"
                            spellCheck={false}
                            required
                            value={email}
                            onChange={(e) => onEmailChange(e.target.value)}
                            className={fieldInputClass()}
                        />
                    </div>
                    {status === "error" && (
                        <FieldAlert>We couldn't send the link just now. Please try again in a minute.</FieldAlert>
                    )}
                    <button type="submit" disabled={status === "loading"} className={cn(stepButtonClass, "mt-1")}>
                        <Busy on={status === "loading"}>{status === "loading" ? "Sending…" : "Email me a link"}</Busy>
                    </button>
                </form>
            )}
            <button
                type="button"
                onClick={onBack}
                className="mt-4 text-sm text-muted underline underline-offset-2 hover:text-ink cursor-pointer"
            >
                Back to log in
            </button>
        </div>
    );
}
