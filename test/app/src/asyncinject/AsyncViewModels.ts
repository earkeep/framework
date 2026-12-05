import type {
  AsyncHydrateViewModel as AsyncHydrateInterface,
  AsyncPlainViewModel as AsyncPlainInterface,
  AsyncOwnViewModel as AsyncOwnInterface,
  AsyncRootViewModel as AsyncRootInterface,
  AsyncFrameViewModel as AsyncFrameInterface,
  AsyncShadowFrameViewModel as AsyncShadowFrameInterface,
  AsyncLeafViewModel as AsyncLeafInterface,
} from "./views";

export class AsyncPlainViewModel implements AsyncPlainInterface {
  label = "AsyncPlain";
}

export class AsyncOwnViewModel implements AsyncOwnInterface {
  label = "AsyncOwn";
}

export class AsyncRootViewModel implements AsyncRootInterface {
  label = "AsyncRoot";
}

export class AsyncFrameViewModel implements AsyncFrameInterface {
  label = "AsyncFrame";
}

export class AsyncShadowFrameViewModel implements AsyncShadowFrameInterface {
  label = "AsyncShadowFrame";
}

export class AsyncLeafViewModel implements AsyncLeafInterface {
  label = "AsyncLeaf";
}

export class AsyncHydrateViewModel implements AsyncHydrateInterface {
  label = "AsyncHydrate";
  count = 0;
  inc() {
    this.count++;
  }
}
