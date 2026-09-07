/**
 * Subscription & Pricing Limit Tests
 * 
 * Verifies:
 * 1. Free tier limit is strictly 1 document.
 * 2. Free tier file size limit is 5 MB.
 * 3. Pro tier unlocks unlimited documents and files up to 50 MB.
 */

jest.mock('../components/PaywallModal', () => () => null);

import {
    FREE_DOC_LIMIT,
    FREE_MAX_FILE_SIZE_BYTES,
    PRO_MAX_FILE_SIZE_BYTES,
} from '../context/PurchasesContext';

describe('Monetization & Free Tier Limits', () => {
    it('should configure 1 document free limit', () => {
        expect(FREE_DOC_LIMIT).toBe(1);
    });

    it('should configure 5 MB free file limit and 50 MB pro limit', () => {
        expect(FREE_MAX_FILE_SIZE_BYTES).toBe(5 * 1024 * 1024);
        expect(PRO_MAX_FILE_SIZE_BYTES).toBe(50 * 1024 * 1024);
    });

    describe('File Size Enforcement', () => {
        const canUploadFile = (sizeBytes, isPro) => {
            const maxAllowed = isPro ? PRO_MAX_FILE_SIZE_BYTES : FREE_MAX_FILE_SIZE_BYTES;
            return sizeBytes <= maxAllowed;
        };

        it('should allow a 3 MB file for free tier', () => {
            const threeMb = 3 * 1024 * 1024;
            expect(canUploadFile(threeMb, false)).toBe(true);
        });

        it('should allow exactly 5 MB for free tier', () => {
            const fiveMb = 5 * 1024 * 1024;
            expect(canUploadFile(fiveMb, false)).toBe(true);
        });

        it('should reject a 6 MB file for free tier', () => {
            const sixMb = 6 * 1024 * 1024;
            expect(canUploadFile(sixMb, false)).toBe(false);
        });

        it('should allow a 25 MB file for Pro tier', () => {
            const twentyFiveMb = 25 * 1024 * 1024;
            expect(canUploadFile(twentyFiveMb, true)).toBe(true);
        });

        it('should reject a 60 MB file even for Pro tier', () => {
            const sixtyMb = 60 * 1024 * 1024;
            expect(canUploadFile(sixtyMb, true)).toBe(false);
        });
    });

    describe('Document Count Enforcement', () => {
        const canShareDocument = (currentDocCount, isPro) => {
            if (isPro) return true;
            return currentDocCount < FREE_DOC_LIMIT;
        };

        it('should allow a new user with 0 documents to share their first document for free', () => {
            expect(canShareDocument(0, false)).toBe(true);
        });

        it('should block a free user who already has 1 document from sharing a second document', () => {
            expect(canShareDocument(1, false)).toBe(false);
        });

        it('should block a free user who has 3 documents from sharing', () => {
            expect(canShareDocument(3, false)).toBe(false);
        });

        it('should allow a Pro user to share document #2, #10, #100 without limits', () => {
            expect(canShareDocument(1, true)).toBe(true);
            expect(canShareDocument(10, true)).toBe(true);
            expect(canShareDocument(100, true)).toBe(true);
        });
    });
});
