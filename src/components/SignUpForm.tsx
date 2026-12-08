import { signUpUser } from "@/lib/auth.ts";
import {useNavigate, useRouter} from "@tanstack/react-router"
import {useState} from "react";
import { FieldAlert } from "@/components/FieldAlert.tsx";
import { fieldHelpClass, fieldInputClass, fieldLabelClass, stepButtonClass } from "@/components/checkout/field-styles.ts";
import { friendlyAuthError, MIN_PASSWORD_LENGTH, PASSWORD_HINT } from "@/lib/auth-messages.ts";
import { cn } from "@/lib/utils.ts";
import { Busy } from "@/components/Spinner.tsx";

type SignUpFormProps = {
    redirect?: string
    email: string
    onEmailChange: (email: string) => void
}

export function SignUpForm({ redirect, email, onEmailChange }: SignUpFormProps) {
    const [status, setStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
    const [errorMessage, setErrorMessage] = useState("");
    const [password, setPassword] = useState("");
    const navigate = useNavigate();
    const router = useRouter();

    const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();

        // The rule is stated under the field; this is for anyone who missed it.
        // The password is kept, so fixing it is adding characters, not retyping.
        if (password.length < MIN_PASSWORD_LENGTH) {
            setErrorMessage(`Your password needs to be at least ${MIN_PASSWORD_LENGTH} characters.`);
            setStatus("error");
            return;
        }

        setStatus("loading");

        try {
            await signUpUser({ data: { email, password } });

            await router.invalidate();

            setStatus("success");

            const safeRedirect = (r?: string) => (r && r.startsWith('/')) ? r : '/fleet'
            setTimeout(() => {
                navigate({ to: safeRedirect(redirect) as any });
            }, 200);

        } catch (err: any) {
            setStatus("error");
            setErrorMessage(friendlyAuthError(err?.message, "We couldn't create your account. Please try again."));
            setPassword("");
        }
    };

    if (status === "success") {
        // Not "Redirecting you to the fleet": at checkout it goes straight back
        // to the trip.
        return <p role="status" className="text-sm text-muted">Your account is ready. One moment…</p>;
    }

    return (
        <form onSubmit={handleSubmit} className="grid gap-4">
            <div>
                <label htmlFor="email" className={fieldLabelClass}>Email</label>
                <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    value={email}
                    onChange={(e) => onEmailChange(e.target.value)}
                    className={fieldInputClass()}
                />
            </div>
            <div>
                <label htmlFor="password" className={fieldLabelClass}>Password</label>
                <input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    required
                    aria-describedby="password-hint"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={fieldInputClass(status === "error")}
                />
                <p id="password-hint" className={fieldHelpClass}>{PASSWORD_HINT}</p>
            </div>
            {status === "error" && <FieldAlert>{errorMessage}</FieldAlert>}
            <button type="submit" disabled={status === "loading"} className={cn(stepButtonClass, "mt-1")}>
                <Busy on={status === "loading"}>{status === "loading" ? "Creating your account…" : "Create account"}</Busy>
            </button>
        </form>
    );
}
