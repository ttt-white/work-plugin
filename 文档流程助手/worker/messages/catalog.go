package messages

import "context"

func (b *BotService) ReadCatalog(ctx context.Context) (any, error) {
	var catalog any
	err := b.app.host.Call(ctx, "execution.catalog", nil, &catalog)
	return catalog, err
}

func (b *BotService) ReadDelivery(ctx context.Context, ref BotTaskRef) (any, error) {
	var result any
	err := b.app.host.Call(ctx, "execution.delivery", ref, &result)
	return result, err
}

func (b *BotService) ReadSessions(ctx context.Context) (any, error) {
	var out any
	e := b.app.host.Call(ctx, "execution.sessions", nil, &out)
	return out, e
}
