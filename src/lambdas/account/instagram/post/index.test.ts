import { APIGatewayProxyEvent } from "aws-lambda";
import { defaultStore } from "../../../utils/account/store";
import { saveInstagramConnection } from "../../../utils/instagram/connection-store";
import {
  fetchInstagramBusinessAccount,
} from "../../../utils/instagram/graph-api";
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

jest.mock("../../../utils/instagram/graph-api", () => ({
  fetchInstagramBusinessAccount: jest.fn(),
  InstagramGraphError: class InstagramGraphError extends Error {
    constructor(
      message: string,
      readonly status: number,
      readonly code?: string,
    ) {
      super(message);
      this.name = "InstagramGraphError";
    }
  },
}));

jest.mock("../../../utils/instagram/connection-store", () => ({
  saveInstagramConnection: jest.fn(),
}));

function event(body: unknown): APIGatewayProxyEvent {
  return {
    body: JSON.stringify(body),
    headers: {},
    multiValueHeaders: {},
    httpMethod: "POST",
    isBase64Encoded: false,
    path: "/api/account/instagram/connect",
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

describe("POST /account/instagram/connect", () => {
  const getProfile = jest.fn();
  const findAccountIdByIgUserId = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (defaultStore as jest.Mock).mockReturnValue({
      getProfile,
      findAccountIdByIgUserId,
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
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    });
    findAccountIdByIgUserId.mockResolvedValue(null);
    (subscribePageToApp as jest.Mock).mockResolvedValue(undefined);
    (fetchPageAccessToken as jest.Mock).mockResolvedValue({
      pageAccessToken: "page-token-123",
      pageName: "My Business Page",
    });
    (fetchInstagramBusinessAccount as jest.Mock).mockResolvedValue({
      igUserId: "17841400123456789",
      igUsername: "circuitfit",
    });
    (saveInstagramConnection as jest.Mock).mockResolvedValue({
      connected: true,
      igUserId: "17841400123456789",
      igUsername: "circuitfit",
      pageId: "111222333",
      connectedAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    });
  });

  it("fetches page token, IG account, and stores connection", async () => {
    const response = await handler(
      event({
        userAccessToken: "user-token-abc",
        pageId: "111222333",
      }),
    );

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.data.connected).toBe(true);
    expect(body.data.igUserId).toBe("17841400123456789");
    expect(body.data.igUsername).toBe("circuitfit");

    expect(fetchPageAccessToken).toHaveBeenCalledWith({
      pageId: "111222333",
      userAccessToken: "user-token-abc",
    });
    expect(fetchInstagramBusinessAccount).toHaveBeenCalledWith({
      pageId: "111222333",
      pageAccessToken: "page-token-123",
    });
    expect(subscribePageToApp).toHaveBeenCalledWith({
      pageId: "111222333",
      pageAccessToken: "page-token-123",
    });
    expect(saveInstagramConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: "account-1",
        igUserId: "17841400123456789",
        igUsername: "circuitfit",
        pageId: "111222333",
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

  it("returns 409 when IG account is already linked to another account", async () => {
    findAccountIdByIgUserId.mockResolvedValue("other-account");

    const response = await handler(
      event({ userAccessToken: "token", pageId: "111222333" }),
    );

    expect(response.statusCode).toBe(409);
    expect(JSON.parse(response.body).code).toBe("INSTAGRAM_IN_USE");
  });

  it("allows re-connecting an IG account already linked to the same account", async () => {
    findAccountIdByIgUserId.mockResolvedValue("account-1");

    const response = await handler(
      event({ userAccessToken: "token", pageId: "111222333" }),
    );

    expect(response.statusCode).toBe(200);
  });

  it("returns 404 when account profile does not exist", async () => {
    getProfile.mockResolvedValue(null);

    const response = await handler(
      event({ userAccessToken: "token", pageId: "111222333" }),
    );

    expect(response.statusCode).toBe(404);
    expect(JSON.parse(response.body).code).toBe("ACCOUNT_NOT_FOUND");
  });

  it("returns error when no Instagram account is linked to the page", async () => {
    const { InstagramGraphError } = jest.requireMock(
      "../../../utils/instagram/graph-api",
    );
    (fetchInstagramBusinessAccount as jest.Mock).mockRejectedValue(
      new InstagramGraphError("No Instagram business account linked to this page", 404, "IG_NOT_FOUND"),
    );

    const response = await handler(
      event({ userAccessToken: "token", pageId: "111222333" }),
    );

    expect(response.statusCode).toBe(404);
    expect(JSON.parse(response.body).code).toBe("IG_NOT_FOUND");
  });

  it("does not save the connection when the page cannot be subscribed", async () => {
    const { MessengerGraphError } = jest.requireMock(
      "../../../utils/messenger/graph-api",
    );
    (subscribePageToApp as jest.Mock).mockRejectedValue(
      new MessengerGraphError("Failed to subscribe page to app webhooks", 502, "SUBSCRIBE_FAILED"),
    );

    const response = await handler(
      event({ userAccessToken: "token", pageId: "111222333" }),
    );

    expect(response.statusCode).toBe(502);
    expect(JSON.parse(response.body).code).toBe("SUBSCRIBE_FAILED");
    expect(saveInstagramConnection).not.toHaveBeenCalled();
  });
});
