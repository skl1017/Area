// Names for the contract schemas used across clients. They are aliases of the
// generated types, never written by hand.
import type { components as AuthComponents, operations as AuthOperations } from './generated/auth'
import type { components as ConnectorComponents } from './generated/connector'
import type { components as HookComponents } from './generated/hook'
import type { components as RunComponents } from './generated/run'
import type {
  components as WorkflowComponents,
  operations as WorkflowOperations,
} from './generated/workflow'

type AuthSchemas = AuthComponents['schemas']
type ConnectorSchemas = ConnectorComponents['schemas']
type HookSchemas = HookComponents['schemas']
type RunSchemas = RunComponents['schemas']
type WorkflowSchemas = WorkflowComponents['schemas']

export type Locale = AuthSchemas['Locale']
export type TokenPair = AuthSchemas['TokenPair']
export type User = AuthSchemas['User']
export type Identity = AuthSchemas['Identity']
export type RegisterInput = AuthSchemas['RegisterInput']
export type LoginInput = AuthSchemas['LoginInput']
export type VerifyEmailInput = AuthSchemas['VerifyEmailInput']
export type ResendInput = AuthSchemas['ResendInput']
export type RefreshInput = AuthSchemas['RefreshInput']
export type OidcTokenInput = AuthSchemas['OidcTokenInput']
export type OidcStartQuery = AuthOperations['startOidcLogin']['parameters']['query']
export type OidcProvider = AuthOperations['startOidcLogin']['parameters']['path']['provider']

export type Connection = ConnectorSchemas['Connection']
export type ConnectionList = ConnectorSchemas['ConnectionList']
export type AuthorizeOutput = ConnectorSchemas['AuthorizeOutput']

export type About = WorkflowSchemas['About']
export type Catalog = WorkflowSchemas['Catalog']
export type CatalogService = WorkflowSchemas['CatalogService']
export type CatalogNode = WorkflowSchemas['CatalogNode']
export type CatalogInput = WorkflowSchemas['CatalogInput']
export type CatalogOutput = WorkflowSchemas['CatalogOutput']
export type FieldType = WorkflowSchemas['FieldType']
export type CatalogTranslations =
  WorkflowOperations['getCatalogTranslations']['responses'][200]['content']['application/json']
export type NodeId = WorkflowSchemas['NodeId']
export type Config = WorkflowSchemas['Config']
export type Position = WorkflowSchemas['Position']
export type TriggerInput = WorkflowSchemas['TriggerInput']
export type NodeInput = WorkflowSchemas['NodeInput']
export type Edge = WorkflowSchemas['Edge']
export type Branch = NonNullable<Edge['branch']>
export type WorkflowInput = WorkflowSchemas['WorkflowInput']
export type Workflow = WorkflowSchemas['Workflow']
export type WorkflowSummary = WorkflowSchemas['WorkflowSummary']
export type WorkflowPage = WorkflowSchemas['WorkflowPage']
export type TestInput = WorkflowSchemas['TestInput']
export type TestOutput = WorkflowSchemas['TestOutput']

export type Webhook = HookSchemas['Webhook']
export type WebhookPage = HookSchemas['WebhookPage']
export type WebhookCreateInput = HookSchemas['WebhookCreateInput']
export type WebhookUpdateInput = HookSchemas['WebhookUpdateInput']
export type WebhookSample = HookSchemas['WebhookSample']
export type WebhookSampleList = HookSchemas['WebhookSampleList']
export type WebhookSource = HookSchemas['WebhookSource']

export type Run = RunSchemas['Run']
export type RunSummary = RunSchemas['RunSummary']
export type RunPage = RunSchemas['RunPage']
export type RunStep = RunSchemas['RunStep']
export type RunStatus = RunSchemas['RunStatus']
export type RunMode = RunSchemas['RunMode']
export type StepStatus = RunSchemas['StepStatus']
export type RunError = RunSchemas['RunError']
export type NodeError = RunSchemas['NodeError']
