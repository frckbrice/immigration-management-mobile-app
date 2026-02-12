import {
  validatePassword,
  getPasswordStrength,
} from "@/lib/utils/passwordValidation";

describe("passwordValidation", () => {
  describe("validatePassword", () => {
    it("returns valid for a password meeting all requirements", () => {
      const result = validatePassword("SecurePass1");
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it("returns error when password is too short", () => {
      const result = validatePassword("Short1");
      expect(result.valid).toBe(false);
      expect(result.errors).toContain("Password must be at least 8 characters long");
    });

    it("returns error when password has no uppercase", () => {
      const result = validatePassword("lowercase1");
      expect(result.valid).toBe(false);
      expect(result.errors).toContain(
        "Password must contain at least one uppercase letter"
      );
    });

    it("returns error when password has no lowercase", () => {
      const result = validatePassword("UPPERCASE1");
      expect(result.valid).toBe(false);
      expect(result.errors).toContain(
        "Password must contain at least one lowercase letter"
      );
    });

    it("returns error when password has no number", () => {
      const result = validatePassword("NoNumbers");
      expect(result.valid).toBe(false);
      expect(result.errors).toContain("Password must contain at least one number");
    });

    it("returns multiple errors when multiple requirements fail", () => {
      const result = validatePassword("short");
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(1);
    });
  });

  describe("getPasswordStrength", () => {
    it("returns weak for empty password", () => {
      expect(getPasswordStrength("")).toBe("weak");
    });

    it("returns weak for short passwords with little variety", () => {
      expect(getPasswordStrength("ab")).toBe("weak");
      expect(getPasswordStrength("12345678")).toBe("weak");
    });

    it("returns medium for passwords with some variety", () => {
      expect(getPasswordStrength("Password1")).toBe("medium");
    });

    it("returns strong for long passwords with full variety", () => {
      expect(getPasswordStrength("SecurePass1!")).toBe("strong");
      expect(getPasswordStrength("VeryLongPassword123!")).toBe("strong");
    });
  });
});
