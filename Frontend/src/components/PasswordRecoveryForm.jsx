import { useEffect, useState } from "react";
import { requestRecoveryCode, resetWithRecoveryCode } from "../services/api";

const INPUT_CLASS = "w-full bg-[#f7f7f7] border border-black/[0.08] rounded-xl px-4 py-3 text-base text-[#1a1a1a] outline-none focus:ring-2 focus:ring-[#bd2e3c]/30";
const BUTTON_CLASS = "w-full bg-[#bd2e3c] text-white font-bold py-3 rounded-xl hover:bg-[#a92834] disabled:opacity-50";

export default function PasswordRecoveryForm({ onBack }) {
  const [channel, setChannel] = useState("email");
  const [destination, setDestination] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [complete, setComplete] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (!resendAt) return;
    const update = () => setSecondsLeft(Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [resendAt]);

  const sendCode = async () => {
    setError("");
    setLoading(true);
    try {
      const data = await requestRecoveryCode(channel, destination.trim());
      setChallengeId(data.challengeId);
      setCode("");
      setNotice(data.message);
      setResendAt(Date.now() + 60000);
    } catch (err) {
      setError(err.message || "Unable to send a code. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!challengeId) {
      await sendCode();
      return;
    }
    setError("");
    if (password !== confirmation) {
      setError("Your passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      const data = await resetWithRecoveryCode(challengeId, code.trim(), password);
      setNotice(data.message);
      setPassword("");
      setConfirmation("");
      setCode("");
      setComplete(true);
    } catch (err) {
      setError(err.message || "Unable to reset your password. Request a new code and try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="mb-4 text-sm text-[#1a1a1a]">{notice}</p>}
      {!complete && (
        <form onSubmit={handleSubmit}>
          <fieldset disabled={loading} className="flex flex-col gap-4">
            {!challengeId ? (
              <>
                <fieldset className="flex gap-5">
                  <legend className="mb-3 text-sm font-medium">Where would you like your verification code?</legend>
                  {[
                    { value: "email", label: "Email" },
                    { value: "sms", label: "Phone (SMS)" },
                  ].map((option) => (
                    <label key={option.value} className="flex min-h-11 items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name="recoveryChannel"
                        value={option.value}
                        checked={channel === option.value}
                        onChange={() => {
                          setChannel(option.value);
                          setDestination("");
                          setError("");
                          setNotice("");
                        }}
                        className="accent-[#bd2e3c]"
                      />
                      {option.label}
                    </label>
                  ))}
                </fieldset>
                <label className="flex flex-col gap-2 text-sm font-medium">
                  {channel === "email" ? "Account email" : "Verified account phone number"}
                  <input
                    type={channel === "email" ? "email" : "tel"}
                    autoComplete={channel === "email" ? "email" : "tel"}
                    value={destination}
                    onChange={(event) => setDestination(event.target.value)}
                    placeholder={channel === "email" ? "you@example.com" : "+12125550123"}
                    required
                    maxLength={channel === "email" ? 254 : 16}
                    pattern={channel === "sms" ? "\\+[1-9][0-9]{6,14}" : undefined}
                    aria-describedby="recovery-help"
                    className={INPUT_CLASS}
                  />
                </label>
                <p id="recovery-help" className="text-xs text-[#717171]">
                  {channel === "email"
                    ? "Use the email address associated with your password account."
                    : "Include your country code. Your phone must already be verified and linked to your password account. Use email if you have not verified your phone."}
                </p>
              </>
            ) : (
              <>
                <p className="text-sm text-[#717171]">Enter the code delivered to {destination} and choose a new password.</p>
                <label className="flex flex-col gap-2 text-sm font-medium">
                  Verification code
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    required
                    pattern="[0-9]{4,10}"
                    minLength={4}
                    maxLength={10}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-2 text-sm font-medium">
                  New password
                  <input type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={8} maxLength={128} className={INPUT_CLASS} />
                </label>
                <label className="flex flex-col gap-2 text-sm font-medium">
                  Confirm new password
                  <input type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required minLength={8} maxLength={128} className={INPUT_CLASS} />
                </label>
              </>
            )}
            <button type="submit" className={BUTTON_CLASS} disabled={loading}>
              {loading ? "Please wait…" : challengeId ? "Verify code and reset password" : "Send verification code"}
            </button>
            {challengeId && (
              <>
                <button type="button" disabled={loading || secondsLeft > 0} onClick={sendCode} className="min-h-11 text-sm underline disabled:opacity-50">
                  {secondsLeft > 0 ? `Resend code in ${secondsLeft}s` : "Resend code"}
                </button>
                <button type="button" onClick={() => {
                  setChallengeId("");
                  setCode("");
                  setPassword("");
                  setConfirmation("");
                  setError("");
                  setNotice("");
                }} className="min-h-11 text-sm underline">Change email or phone</button>
              </>
            )}
          </fieldset>
        </form>
      )}
      <button type="button" onClick={onBack} disabled={loading} className="mt-4 min-h-11 text-sm underline disabled:opacity-50">Back to sign in</button>
    </div>
  );
}
