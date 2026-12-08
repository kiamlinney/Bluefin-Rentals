import {getUserWithProfile, loginUser} from "@/lib/auth.ts";
import { useNavigate, useRouter } from "@tanstack/react-router"
import {useState} from "react";
import { FieldAlert } from "@/components/FieldAlert.tsx";
import { fieldInputClass, fieldLabelClass, stepButtonClass } from "@/components/checkout/field-styles.ts";
import { friendlyAuthError } from "@/lib/auth-messages.ts";
import { cn } from "@/lib/utils.ts";
import { Busy } from "@/components/Spinner.tsx";

type LoginFormProps = {
    redirect?: string
    email: string
    onEmailChange: (email: string) => void
    onForgotPassword: () => void
}

export function LoginForm({redirect, email, onEmailChange, onForgotPassword}: LoginFormProps) {
    const [status, setStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
    const [errorMessage, setErrorMessage] = useState("");
    const [password, setPassword] = useState("");
    const router = useRouter();

    const navigate = useNavigate();

    const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();

        setStatus("loading");
        setErrorMessage("");

        try {
            await loginUser({
                data: { identifier: email, password },
            });

            await router.invalidate();

            const u = await getUserWithProfile()
            setStatus("success");

            const isAdminPath = (p?: string) => !!p && p.startsWith('/admin')
            const next = u?.is_admin
                ? (isAdminPath(redirect) ? redirect!
                    : '/admin/trips/booked')
                : (redirect && !isAdminPath(redirect) ? redirect
                    : '/fleet')

            setTimeout(() => navigate({ to: next as any }), 200)
        } catch (err: any) {
            setStatus("error");
            setErrorMessage(friendlyAuthError(err?.message, "We couldn't log you in. Please try again."));
            // Clearing the password on a failed attempt; the email stays.
            setPassword("");
        }
    };

    if (status === "success") {
        return <p role="status" className="text-sm text-muted">You're logged in. One moment…</p>;
    }

    return (
        <form onSubmit={handleSubmit} className="grid gap-4">
            <div>
                {/* Plain text, not type="email": owners sign in with a username (login.server.ts). */}
                <label htmlFor="identifier" className={fieldLabelClass}>Email</label>
                <input
                    id="identifier"
                    name="identifier"
                    type="text"
                    inputMode="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    value={email}
                    onChange={(e) => onEmailChange(e.target.value)}
                    className={fieldInputClass()}
                />
            </div>
            <div>
                <div className="flex items-baseline justify-between gap-3 mb-1.5">
                    <label htmlFor="password" className="text-sm font-medium text-ink">Password</label>
                    <button
                        type="button"
                        onClick={onForgotPassword}
                        className="text-sm text-muted underline underline-offset-2 hover:text-ink cursor-pointer"
                    >
                        Forgot your password?
                    </button>
                </div>
                <input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={fieldInputClass(status === "error")}
                />
            </div>
            {status === "error" && <FieldAlert>{errorMessage}</FieldAlert>}
            <button type="submit" disabled={status === "loading"} className={cn(stepButtonClass, "mt-1")}>
                <Busy on={status === "loading"}>{status === "loading" ? "Logging in…" : "Log in"}</Busy>
            </button>
        </form>
    );
}
