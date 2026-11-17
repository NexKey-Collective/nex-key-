import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useNavigate, useSearchParams } from "react-router-dom";
import { saveSignupProfile, syncUser } from "../services/api";
import PasswordRecoveryForm from "../components/PasswordRecoveryForm";
import logo from "../assets/logo.png";

const PITCH_CHECKLIST = [
  "Personalized match scores",
  "Save deals to your workspace",
  "Create custom Buy Boxes",
  "Connect directly with sellers",
];

export default function LoginPage() {
  const { loginWithEmail, signupWithEmail, loginWithGoogle, retrySync } =
    useAuth();
  const navigate = useNavigate();

  const [searchParams] = useSearchParams();
  const signupRequested = searchParams.get("mode") === "signup";
  const [flipped, setFlipped] = useState(signupRequested);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [zipCodes, setZipCodes] = useState("");
  const [profileUser, setProfileUser] = useState(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSignup, setIsSignup] = useState(signupRequested);
  const [error, setError] = useState("");
  const [resetMode, setResetMode] = useState(false);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setIsSignup(signupRequested);
    setFlipped(signupRequested);
  }, [signupRequested]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      if (isSignup || profileUser) {
        const zips = [...new Set(zipCodes.trim().split(/[\s,]+/))];
        if (!name.trim() || !/^[+()\d\s.-]+$/.test(phone) ||
            phone.replace(/\D/g, "").length < 7 || phone.replace(/\D/g, "").length > 15 ||
            zips.length > 100 || !zips.every((zip) => /^\d{5}$/.test(zip))) {
          setError("Enter your name, a valid phone number, and five-digit ZIP codes.");
          return;
        }
        if (!profileUser) {
          const created = await signupWithEmail(email.trim(), password);
          setProfileUser(created);
        }
        try {
          await saveSignupProfile({ name: name.trim(), phone: phone.trim(), zipCodes: zips });
        } catch {
          setError("Your account is ready, but your details could not be saved. Please try again.");
          return;
        }
        await retrySync();
      } else {
        await loginWithEmail(email, password);
      }
      navigate("/deals");
    } catch (err) {
      setError(
        "Unable to sign in or complete this request. Check your details and try again.",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setError("");
    setLoading(true);

    try {
      const current = await loginWithGoogle();
      const { user } = await syncUser();
      if (!user.name || !user.phone || !user.zipCodes?.length) {
        setProfileUser(current);
        setName(user.name || current.displayName || "");
        setEmail(current.email || "");
        setPhone(user.phone || "");
        setZipCodes(user.zipCodes?.join(", ") || "");
        setIsSignup(true);
        setResetMode(false);
        setFlipped(true);
        return;
      }
      navigate("/deals");
    } catch (err) {
      setError(
        "Unable to sign in or complete this request. Check your details and try again.",
      );
    } finally {
      setLoading(false);
    }
  };

  const goToForm = (signup) => {
    setResetMode(false);
    setNotice("");
    setIsSignup(signup);
    setError("");
    setFlipped(true);
  };

  return (
    <div className="min-h-screen bg-[#f7f7f7] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md" style={{ perspective: "1600px" }}>
        <div
          className={`relative w-full ${isSignup || resetMode ? "min-h-[900px]" : "min-h-[600px]"} transition-transform duration-700`}
          style={{
            transformStyle: "preserve-3d",
            transform: flipped ? "rotateY(180deg)" : "rotateY(0deg)",
          }}
        >
          {/* Front: pitch card */}
          <div
            className="absolute inset-0 bg-white rounded-2xl shadow-lg border border-black/[0.08] p-8 flex flex-col justify-center overflow-y-auto"
            aria-hidden={flipped}
            inert={flipped ? "" : undefined}
            style={{
              backfaceVisibility: "hidden",
              visibility: flipped ? "hidden" : "visible",
            }}
          >
            <p
              className="text-[#bd2e3c] text-[13px] font-bold uppercase tracking-wide mb-3"
              style={{ fontFamily: "'DM Sans', sans-serif" }}
            >
              Free NexKey account
            </p>

            <h2
              className="text-[26px] font-bold text-[#1a1a1a] tracking-tight leading-tight mb-4"
              style={{ fontFamily: "'DM Sans', sans-serif" }}
            >
              Unlock the full NexKey experience
            </h2>

            <p
              className="text-[15px] text-[#717171] leading-relaxed mb-7"
              style={{ fontFamily: "'DM Sans', sans-serif" }}
            >
              Create a free NexKey account to unlock personalized
              recommendations, save deals, create Buy Boxes, and connect with
              sellers.
            </p>

            <div className="flex flex-col gap-3.5 mb-8">
              {PITCH_CHECKLIST.map((item) => (
                <div key={item} className="flex items-center gap-3">
                  <span className="w-6 h-6 bg-[#bd2e3c]/10 rounded-full flex items-center justify-center shrink-0">
                    <svg
                      className="w-3.5 h-3.5 text-[#bd2e3c]"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={3}
                        d="M5 13l4 4L19 7"
                      />
                    </svg>
                  </span>
                  <span
                    className="text-[15px] text-[#1a1a1a]"
                    style={{ fontFamily: "'DM Sans', sans-serif" }}
                  >
                    {item}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => goToForm(true)}
                className="flex-1 bg-[#bd2e3c] text-white text-[15px] font-bold py-3 rounded-xl shadow-[0_4px_6px_rgba(255,90,95,0.25)] hover:bg-[#a92834] transition-all duration-200 active:scale-95"
                style={{ fontFamily: "'DM Sans', sans-serif" }}
              >
                Sign Up
              </button>
              <button
                onClick={() => goToForm(false)}
                className="flex-1 bg-white border border-black/[0.10] text-[#1a1a1a] text-[15px] font-medium py-3 rounded-xl hover:bg-[#f7f7f7] transition-all"
                style={{ fontFamily: "'DM Sans', sans-serif" }}
              >
                Log In
              </button>
            </div>
          </div>

          {/* Back: auth form card */}
          <div
            className="absolute inset-0 bg-white rounded-2xl shadow-lg border border-black/[0.08] p-8 overflow-y-auto"
            aria-hidden={!flipped}
            inert={!flipped ? "" : undefined}
            style={{
              backfaceVisibility: "hidden",
              transform: "rotateY(180deg)",
              visibility: flipped ? "visible" : "hidden",
            }}
          >
            <button
              onClick={() => setFlipped(false)}
              className="flex items-center gap-1.5 text-[13px] font-medium text-[#717171] hover:text-[#1a1a1a] transition-colors mb-4"
              style={{ fontFamily: "'DM Sans', sans-serif" }}
            >
              <svg
                className="w-3.5 h-3.5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M15 19l-7-7 7-7"
                />
              </svg>
              Back
            </button>

            {/* Logo */}
            <div className="flex items-center justify-center mb-8">
              <img src={logo} alt="NexKey Collective" className="h-12 w-auto" />
            </div>

            <h2
              className="text-[24px] text-[#1a1a1a] text-center mb-6"
              style={{ fontFamily: "'Archivo Black', sans-serif" }}
            >
              {resetMode
                ? "Reset Password"
                : profileUser
                  ? "Complete Your Profile"
                  : isSignup
                  ? "Create Account"
                  : "Welcome Back"}
            </h2>

            {error && (
              <div
                role="alert"
                className="bg-red-50 border border-red-200 text-red-600 text-[14px] rounded-xl px-4 py-3 mb-4"
              >
                {error}
              </div>
            )}

            {notice && (
              <p role="status" className="mb-4 text-sm text-green-800">
                {notice}
              </p>
            )}
            {resetMode ? (
              <PasswordRecoveryForm onBack={() => {
                setResetMode(false);
                setError("");
                setNotice("");
              }} />
            ) : <>
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              {isSignup && (
                <>
                  {[
                    { label: "Full name", value: name, change: setName, type: "text", autoComplete: "name", maxLength: 120 },
                    { label: "Phone number", value: phone, change: setPhone, type: "tel", autoComplete: "tel", maxLength: 40 },
                    { label: "ZIP codes of interest", value: zipCodes, change: setZipCodes, type: "text", autoComplete: "off", maxLength: 700 },
                  ].map((field) => (
                    <label key={field.label} className="flex flex-col gap-1.5 text-sm font-medium text-[#1a1a1a]">
                      {field.label}
                      <input
                        aria-label={field.label}
                        type={field.type}
                        autoComplete={field.autoComplete}
                        value={field.value}
                        onChange={(event) => field.change(event.target.value)}
                        required
                        maxLength={field.maxLength}
                        aria-describedby={field.label === "ZIP codes of interest" ? "zip-help" : undefined}
                        className="w-full bg-[#f7f7f7] border border-black/[0.08] rounded-xl px-4 py-3 text-base outline-none focus:ring-2 focus:ring-[#bd2e3c]/30"
                      />
                      {field.label === "ZIP codes of interest" && (
                        <span id="zip-help" className="text-xs font-normal text-[#717171]">Enter five-digit ZIP codes separated by commas, e.g. 10001, 07030.</span>
                      )}
                    </label>
                  ))}
                </>
              )}
              <input
                aria-label="Email"
                autoComplete="email"
                readOnly={Boolean(profileUser)}
                type="email"
                placeholder="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full bg-[#f7f7f7] border border-black/[0.08] rounded-xl px-4 py-3 text-[16px] text-[#1a1a1a] placeholder:text-[rgba(26,26,26,0.5)] outline-none focus:ring-2 focus:ring-[#bd2e3c]/30 focus:border-[#bd2e3c]/30"
                style={{ fontFamily: "'DM Sans', sans-serif" }}
              />
              {!profileUser && (
                <input
                  aria-label="Password"
                  autoComplete={isSignup ? "new-password" : "current-password"}
                  type="password"
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={isSignup ? 8 : 6}
                  className="w-full bg-[#f7f7f7] border border-black/[0.08] rounded-xl px-4 py-3 text-[16px] text-[#1a1a1a] placeholder:text-[rgba(26,26,26,0.5)] outline-none focus:ring-2 focus:ring-[#bd2e3c]/30 focus:border-[#bd2e3c]/30"
                  style={{ fontFamily: "'DM Sans', sans-serif" }}
                />
              )}
              <button
                type="submit"
                disabled={loading}
                className="bg-[#bd2e3c] text-white text-[16px] font-bold py-3 rounded-xl shadow-[0_4px_6px_rgba(255,90,95,0.25)] hover:bg-[#a92834] transition-all duration-200 active:scale-95 disabled:opacity-50"
                style={{ fontFamily: "'DM Sans', sans-serif" }}
              >
                {loading
                  ? "Loading..."
                  : isSignup
                    ? (profileUser ? "Save details" : "Sign Up")
                    : "Sign In"}
              </button>
            </form>
            {!isSignup && !profileUser && (
              <button
                className="mt-4 underline text-sm min-h-11"
                onClick={() => {
                  setResetMode(true);
                  setError("");
                  setNotice("");
                }}
              >
                Forgot password?
              </button>
            )}

            </>}
            {!profileUser && !resetMode && <>
            <div className="flex items-center gap-4 my-5">
              <div className="flex-1 h-px bg-black/[0.08]" />
              <span
                className="text-[13px] text-[#717171]"
                style={{ fontFamily: "'DM Sans', sans-serif" }}
              >
                or
              </span>
              <div className="flex-1 h-px bg-black/[0.08]" />
            </div>

            <button
              onClick={handleGoogle}
              disabled={loading}
              className="w-full flex items-center justify-center gap-3 bg-white border border-black/[0.08] rounded-xl py-3 text-[16px] font-medium text-[#1a1a1a] hover:bg-[#f7f7f7] transition-all disabled:opacity-50"
              style={{ fontFamily: "'DM Sans', sans-serif" }}
            >
              <svg className="w-5 h-5" viewBox="0 0 24 24">
                <path
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                  fill="#4285F4"
                />
                <path
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  fill="#34A853"
                />
                <path
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  fill="#FBBC05"
                />
                <path
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  fill="#EA4335"
                />
              </svg>
              Continue with Google
            </button>

            <p
              className="text-center text-[14px] text-[#717171] mt-6"
              style={{ fontFamily: "'DM Sans', sans-serif" }}
            >
              {isSignup ? "Already have an account?" : "Don't have an account?"}{" "}
              <button
                onClick={() => {
                  setResetMode(false);
                  setNotice("");
                  setIsSignup(!isSignup);
                  setError("");
                }}
                className="text-[#bd2e3c] font-medium hover:underline"
              >
                {isSignup ? "Sign In" : "Sign Up"}
              </button>
            </p>
            </>}
          </div>
        </div>
      </div>
    </div>
  );
}
