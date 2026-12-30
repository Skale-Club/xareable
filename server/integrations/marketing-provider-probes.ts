const REQUEST_TIMEOUT_MS = 15_000;

export async function sendGa4TestEvent(measurementId: string, apiSecret: string): Promise<{ success: boolean; message: string }> {
    const url =
        `https://www.google-analytics.com/debug/mp/collect?measurement_id=${encodeURIComponent(measurementId)}` +
        `&api_secret=${encodeURIComponent(apiSecret)}`;

    const body = {
        client_id: `admin_test_${Date.now()}`,
        events: [
            {
                name: "admin_integration_test",
                params: { source: "admin", timestamp: new Date().toISOString() },
            },
        ],
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
        const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: controller.signal,
        });

        clearTimeout(timeout);

        const raw = await response.text().catch(() => "");
        let parsed: unknown = null;
        try {
            parsed = raw ? JSON.parse(raw) : null;
        } catch {
            parsed = null;
        }

        if (!response.ok) {
            const p = parsed as Record<string, any> | null;
            return {
                success: false,
                message: p?.error?.message || raw || `GA4 request failed (${response.status})`,
            };
        }

        const p = parsed as Record<string, any> | null;
        const validationMessages = Array.isArray(p?.validationMessages)
            ? p.validationMessages
            : [];
        const blockingError = validationMessages.find((item: any) => String(item?.severity || "").toUpperCase() === "ERROR");
        if (blockingError) {
            return {
                success: false,
                message: String(blockingError.description || "GA4 validation failed"),
            };
        }

        return { success: true, message: "Connection successful" };
    } catch (error: unknown) {
        clearTimeout(timeout);
        const isTimeout = error instanceof Error && error.name === "AbortError";
        return {
            success: false,
            message: isTimeout ? "GA4 request timed out" : (error instanceof Error ? error.message : "GA4 request failed"),
        };
    }
}

export async function sendFacebookDatasetTestEvent(
    datasetId: string,
    accessToken: string,
    testEventCode: string | null,
): Promise<{ success: boolean; message: string }> {
    const url = `https://graph.facebook.com/v20.0/${encodeURIComponent(datasetId)}/events`;
    const body: Record<string, unknown> = {
        data: [
            {
                event_name: "admin_integration_test",
                event_time: Math.floor(Date.now() / 1000),
                event_id: `admin_test_${Date.now()}`,
                action_source: "website",
                user_data: {
                    client_ip_address: "127.0.0.1",
                    client_user_agent: "Admin_Test_Connection/1.0",
                },
                custom_data: { source: "admin" },
            },
        ],
        access_token: accessToken,
    };

    if (testEventCode) {
        body.test_event_code = testEventCode;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
        const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: controller.signal,
        });

        clearTimeout(timeout);

        const raw = await response.text().catch(() => "");
        let parsed: unknown = null;
        try {
            parsed = raw ? JSON.parse(raw) : null;
        } catch {
            parsed = null;
        }

        const p = parsed as Record<string, any> | null;

        if (!response.ok) {
            return {
                success: false,
                message: p?.error?.message || raw || `Facebook request failed (${response.status})`,
            };
        }

        if (p?.error?.message) {
            return {
                success: false,
                message: String(p.error.message),
            };
        }

        return { success: true, message: "Connection successful" };
    } catch (error: unknown) {
        clearTimeout(timeout);
        const isTimeout = error instanceof Error && error.name === "AbortError";
        return {
            success: false,
            message: isTimeout ? "Facebook request timed out" : (error instanceof Error ? error.message : "Facebook request failed"),
        };
    }
}
