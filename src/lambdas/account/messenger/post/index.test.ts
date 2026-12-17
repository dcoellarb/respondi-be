import { APIGatewayProxyEvent } from "aws-lambda";
import { defaultStore } from "../../../utils/account/store";
import { saveMessengerConnection } from "../../../utils/messenger/connection-store";
import {
  fetchPageAccessToken,
  subscribePageToApp,
} from "../../../utils/messenger/graph-api";
import { handler } from "./index";

jest.mock("../../../utils/account/store", () => ({
  defaultStore: jest.fn(),
}));

jest.mock("../../../utils/messenger/graph-api", () => ({
  fetchPageAccessToken: jest.fn(),
  subscribePageToApp: jest.fn(),
  MessengerGraphError: class MessengerGraphError extends Error {
    constructor(
      message: string,
      readonly status: number,
      readonly code?: string,
    ) {
      super(message);
      this.name = "MessengerGraphError";
    }
  },
}));

jest.mock("../../../utils/messenger/connection-store", () => ({
  saveMessengerConnection: jest.fn(),
}));

function event(body: unknown): APIGatewayProxyEvent {
  return {
    body: JSON.stringify(body),
    headers: {},
    multiValueHeaders: {},
    httpMethod: "POST",
    isBase64Encoded: false,
    path: "/api/account/messenger/connect",
    pathParameters: null,
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    stageVariables: null,
    resource: "",
    requestContext: {
      accountId: "",
      apiId: "",
      authorizer: {
        claims: {
          sub: "account-1",
          username: "account-1",
        },
      },
      protocol: "",
      httpMethod: "POST",
      identity: {} as never,
      path: "",
      stage: "",
      requestId: "",
      requestTimeEpoch: 0,
      resourceId: "",
      resourcePath: "",
    },
  } as unknown as APIGatewayProxyEvent;
}

describe("POST /account/messenger/connect", () => {
  const getProfile = jest.fn();
  const findAccountIdByPageId = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (defaultStore as jest.Mock).mockReturnValue({
      getProfile,
      findAccountIdByPageId,
    });
    getProfile.mockResolvedValue({
      accountId: "account-1",
      email: "owner@example.com",
      businessName: "CircuitFit",
      phone: "+15551110000",
      contactName: "Owner",
      contactPhone: null,
      scheduleMode: "business",
      hours: [],
      conversationsThisMonth: 0,
      conversationsMonth: "2026-12",
      conversationsMonthlyLimit: 100,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    });
    findAccountIdByPageId.mockResolvedValue(null);
    (fetchPageAccessToken as jest.Mock).mockResolvedValue({
      pageAccessToken: "page-token-123",
      pageName: "My Business Page",
    });
    (subscribePageToApp as jest.Mock).mockResolvedValue(undefined);
    (saveMessengerConnection as jest.Mock).mockResolvedValue({
      connected: true,
      pageId: "111222333",
      pageName: "My Business Page",
      connectedAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    });
  });

  it("fetches page token, subscribes, and stores connection", async () => {
    const response = await handler(
      event({
        userAccessToken: "user-token-abc",
        pageId: "111222333",
      }),
    );

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.data.connected).toBe(true);
    expect(body.data.pageId).toBe("111222333");
    expect(body.data.pageName).toBe("My Business Page");

    expect(fetchPageAccessToken).toHaveBeenCalledWith({
      pageId: "111222333",
      userAccessToken: "user-token-abc",
    });
    expect(subscribePageToApp).toHaveBeenCalledWith({
      pageId: "111222333",
      pageAccessToken: "page-token-123",
    });
    expect(saveMessengerConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: "account-1",
        pageId: "111222333",
        pageName: "My Business Page",
        pageAccessToken: "page-token-123",
      }),
    );
  });

  it("returns 400 when userAccessToken is missing", async () => {
    const response = await handler(event({ pageId: "111222333" }));
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).code).toBe("MISSING_REQUIRED_FIELDS");
  });

  it("returns 400 when pageId is missing", async () => {
    const response = await handler(event({ userAccessToken: "token" }));
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).code).toBe("MISSING_REQUIRED_FIELDS");
  });

  it("returns 409 when page is already linked to another account", async () => {
    findAccountIdByPageId.mockResolvedValue("other-account");

    const response = await handler(
      event({ userAccessToken: "token", pageId: "111222333" }),
    );

    expect(response.statusCode).toBe(409);
    expect(JSON.parse(response.body).code).toBe("PAGE_IN_USE");
    expect(fetchPageAccessToken).not.toHaveBeenCalled();
  });

  it("allows re-connecting a page already linked to the same account", async () => {
    findAccountIdByPageId.mockResolvedValue("account-1");

    const response = await handler(
      event({ userAccessToken: "token", pageId: "111222333" }),
    );

    expect(response.statusCode).toBe(200);
    expect(fetchPageAccessToken).toHaveBeenCalled();
  });

  it("returns 404 when account profile does not exist", async () => {
    getProfile.mockResolvedValue(null);

    const response = await handler(
      event({ userAccessToken: "token", pageId: "111222333" }),
    );

    expect(response.statusCode).toBe(404);
    expect(JSON.parse(response.body).code).toBe("ACCOUNT_NOT_FOUND");
  });

  it("returns 502 when Graph API fails", async () => {
    const { MessengerGraphError } = jest.requireMock(
      "../../../utils/messenger/graph-api",
    );
    (fetchPageAccessToken as jest.Mock).mockRejectedValue(
      new MessengerGraphError("Token exchange failed", 400, "OAuthException"),
    );

    const response = await handler(
      event({ userAccessToken: "bad-token", pageId: "111222333" }),
    );

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).code).toBe("OAuthException");
  });
});
