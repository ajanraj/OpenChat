import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { useGoogleSignIn } from "@/integrations/convex/auth-hooks";

type DialogAuthProps = {
	open: boolean;
	setOpenAction: (open: boolean) => void;
};

export function DialogAuth({ open, setOpenAction }: DialogAuthProps) {
	const { start, isConnecting, error } = useGoogleSignIn();

	return (
		<Dialog onOpenChange={setOpenAction} open={open}>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle className="text-xl">Sign in to send messages</DialogTitle>
					<DialogDescription className="pt-2 text-base">
						Use your Google account to chat. Your draft won&apos;t be saved or sent when you sign in.
					</DialogDescription>
				</DialogHeader>
				{error ? (
					<div role="alert" className="rounded-md bg-destructive/10 p-3 text-destructive text-sm">
						{error}
					</div>
				) : null}
				<output className="sr-only">{isConnecting ? "Connecting to Google…" : ""}</output>
				<DialogFooter className="mt-6 sm:justify-center">
					<Button
						className="w-full text-base"
						aria-busy={isConnecting}
						disabled={isConnecting}
						onClick={() => void start()}
						size="lg"
						variant="secondary"
					>
						<img
							alt="Google logo"
							className="mr-2 size-4"
							height={20}
							src="https://www.google.com/favicon.ico"
							width={20}
						/>
						<span>{isConnecting ? "Connecting…" : "Continue with Google"}</span>
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
